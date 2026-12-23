"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Code2,
    Copy,
    Check,
    Sparkles,
    CheckCircle2,
    AlertCircle,
    Loader2,
    Save,
    Search,
    FileUp,
    Zap,
} from "lucide-react";
import { useMenu } from "@/store/hooks/useMenu";
import useNotification from "@/store/hooks/useNotification";

function normalizeName(str) {
    return String(str || "")
        .toLowerCase()
        .replace(/[\[\(][^\]\)]*[\]\)]/g, " ")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function normalizeExact(str) {
    return String(str || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

function tokenSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const tokensA = new Set(a.split(" ").filter(Boolean));
    const tokensB = new Set(b.split(" ").filter(Boolean));
    if (tokensA.size === 0 || tokensB.size === 0) return 0;

    let intersection = 0;
    for (const t of tokensA) {
        if (tokensB.has(t)) intersection++;
    }
    const union = new Set([...tokensA, ...tokensB]).size;
    return union === 0 ? 0 : intersection / union;
}

/**
 * Parses Gemini JSON output across multiple common shapes:
 * 1) [{ name, description }]
 * 2) { "Item Name": "Description" }
 * 3) { items: [...] } / { data: [...] } / { descriptions: [...] }
 * 4) Full category menu JSON: [{ name, sub_category: [{ items: [{ name, description }] }] }]
 */
function parseDescriptionJson(rawText) {
    const cleaned = String(rawText || "")
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

    if (!cleaned) return { entries: [], error: null };

    const parsed = JSON.parse(cleaned);
    const entries = [];

    const pushEntry = (name, desc) => {
        const cleanName = String(name || "").trim();
        const cleanDesc = typeof desc === "string" ? desc.trim() : "";
        if (cleanName && cleanDesc) {
            entries.push({ name: cleanName, description: cleanDesc });
        }
    };

    const walkArray = (arr) => {
        for (const el of arr) {
            if (!el || typeof el !== "object") continue;

            // Category / sub_category nested menu structure
            if (Array.isArray(el.sub_category)) {
                for (const sub of el.sub_category) {
                    if (Array.isArray(sub?.items)) {
                        walkArray(sub.items);
                    }
                }
                continue;
            }
            if (Array.isArray(el.items)) {
                walkArray(el.items);
                continue;
            }

            const itemName = el.name || el.item_name || el.itemName || el.title || el.item;
            const itemDesc = el.description ?? el.desc ?? el.details ?? el.summary;
            if (itemName && typeof itemDesc === "string") {
                pushEntry(itemName, itemDesc);
            }
        }
    };

    if (Array.isArray(parsed)) {
        walkArray(parsed);
    } else if (parsed && typeof parsed === "object") {
        const nested = parsed.items || parsed.data || parsed.descriptions || parsed.menu;
        if (Array.isArray(nested)) {
            walkArray(nested);
        } else if (nested && typeof nested === "object") {
            for (const [k, v] of Object.entries(nested)) {
                pushEntry(k, v);
            }
        } else {
            for (const [k, v] of Object.entries(parsed)) {
                if (typeof v === "string") {
                    pushEntry(k, v);
                } else if (v && typeof v === "object") {
                    pushEntry(v.name || k, v.description ?? v.desc);
                }
            }
        }
    }

    return { entries, error: null };
}

function buildGeminiPrompt(allItems, includeMenuList) {
    const base = `You are an expert restaurant menu parser. I will upload a customer menu (PDF, image, or text) containing dish descriptions.

Your task is to extract ONLY the item names and their descriptions and return them as a valid JSON array.

RULES:
1. Return ONLY a JSON array of objects with "name" and "description". No markdown, no explanation.
2. Keep descriptions concise, appetizing, and faithful to the customer's PDF/text.
3. If a dish has no description in the customer's document, skip it (do not invent descriptions unless clearly present).
4. Format:
[
  {
    "name": "Paneer Tikka",
    "description": "Soft cottage cheese cubes marinated in spiced yogurt and chargrilled in a tandoor."
  }
]`;

    if (!includeMenuList || !Array.isArray(allItems) || allItems.length === 0) {
        return base;
    }

    const uniqueNames = Array.from(
        new Set(allItems.map((i) => i?.name?.trim()).filter(Boolean))
    );

    return `${base}

IMPORTANT — Map descriptions to these EXACT menu item names from my menu wherever they match:
${uniqueNames.map((n) => `- ${n}`).join("\n")}`;
}

export default function ImportDescriptionsJsonModal({
    isOpen,
    onClose,
    allItems = [],
    updateItem,
    activePlatform = "",
    onTriggerPetpooja = null,
}) {
    const { saveMenuByResId } = useMenu();
    const notification = useNotification();
    const fileInputRef = useRef(null);

    const [jsonInput, setJsonInput] = useState("");
    const [overwriteExisting, setOverwriteExisting] = useState(true);
    const [copiedType, setCopiedType] = useState(null); // "with-items" | "generic" | null
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [editedDescriptions, setEditedDescriptions] = useState({});
    const [previewFilter, setPreviewFilter] = useState("");
    const [isSaving, setIsSaving] = useState(false);
    const [isTriggering, setIsTriggering] = useState(false);

    const parsedState = useMemo(() => {
        if (!jsonInput.trim()) return { entries: [], error: null };
        try {
            return parseDescriptionJson(jsonInput);
        } catch (err) {
            return { entries: [], error: err.message || "Invalid JSON" };
        }
    }, [jsonInput]);

    const matchResult = useMemo(() => {
        const entries = parsedState.entries || [];
        if (entries.length === 0 || !Array.isArray(allItems) || allItems.length === 0) {
            return { matched: [], unmatched: entries };
        }

        // Build lookup indexes over allItems
        const exactMap = new Map();
        const normMap = new Map();
        const itemRecords = allItems.map((item) => {
            const exact = normalizeExact(item.name);
            const norm = normalizeName(item.name);
            if (exact) {
                if (!exactMap.has(exact)) exactMap.set(exact, []);
                exactMap.get(exact).push(item);
            }
            if (norm) {
                if (!normMap.has(norm)) normMap.set(norm, []);
                normMap.get(norm).push(item);
            }
            return { item, exact, norm };
        });

        const matchedByItemId = new Map();
        const unmatched = [];

        for (const entry of entries) {
            const eExact = normalizeExact(entry.name);
            const eNorm = normalizeName(entry.name);

            let targets = exactMap.get(eExact);
            let matchType = "exact";

            if (!targets || targets.length === 0) {
                targets = normMap.get(eNorm);
                matchType = "exact";
            }

            if (!targets || targets.length === 0) {
                // Fuzzy match fallback
                let bestScore = 0;
                let bestRec = null;
                for (const rec of itemRecords) {
                    const score = tokenSimilarity(eNorm, rec.norm);
                    if (score > bestScore) {
                        bestScore = score;
                        bestRec = rec;
                    }
                }
                if (bestRec && bestScore >= 0.68) {
                    targets = [bestRec.item];
                    matchType = "fuzzy";
                }
            }

            if (targets && targets.length > 0) {
                for (const targetItem of targets) {
                    matchedByItemId.set(targetItem.id, {
                        item: targetItem,
                        sourceName: entry.name,
                        newDescription: entry.description,
                        matchType,
                    });
                }
            } else {
                unmatched.push(entry);
            }
        }

        return {
            matched: Array.from(matchedByItemId.values()),
            unmatched,
        };
    }, [parsedState.entries, allItems]);

    // Auto-select matched rows whenever parsed matches or overwrite toggle changes
    useEffect(() => {
        const next = new Set();
        for (const row of matchResult.matched) {
            const currentDesc = (row.item.description || "").trim();
            const incomingDesc = (editedDescriptions[row.item.id] ?? row.newDescription ?? "").trim();
            if (!incomingDesc) continue;
            if (!overwriteExisting && currentDesc.length > 0) continue;
            if (currentDesc === incomingDesc) continue;
            next.add(row.item.id);
        }
        setSelectedIds(next);
    }, [matchResult.matched, overwriteExisting]);

    const filteredMatched = useMemo(() => {
        const q = previewFilter.trim().toLowerCase();
        if (!q) return matchResult.matched;
        return matchResult.matched.filter(
            (r) =>
                r.item.name?.toLowerCase().includes(q) ||
                r.sourceName?.toLowerCase().includes(q) ||
                r.newDescription?.toLowerCase().includes(q)
        );
    }, [matchResult.matched, previewFilter]);

    const handleCopyPrompt = async (includeMenuList) => {
        try {
            await navigator.clipboard.writeText(buildGeminiPrompt(allItems, includeMenuList));
            const key = includeMenuList ? "with-items" : "generic";
            setCopiedType(key);
            notification.success("Gemini prompt copied! Paste it in Gemini with your PDF/image.", {
                duration: 3000,
            });
            setTimeout(() => setCopiedType(null), 2000);
        } catch {
            notification.error("Could not copy to clipboard.");
        }
    };

    const toggleRow = (id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const handleSelectAll = () => {
        setSelectedIds(new Set(filteredMatched.map((r) => r.item.id)));
    };

    const handleDeselectAll = () => {
        setSelectedIds(new Set());
    };

    const applyUpdates = async (shouldSave) => {
        const rowsToApply = matchResult.matched.filter((r) => selectedIds.has(r.item.id));
        if (rowsToApply.length === 0) {
            notification.error("No descriptions selected to apply.");
            return;
        }

        if (shouldSave) setIsSaving(true);
        try {
            let appliedCount = 0;
            for (const row of rowsToApply) {
                const finalDesc = (editedDescriptions[row.item.id] ?? row.newDescription ?? "").trim();
                if (finalDesc !== (row.item.description || "").trim()) {
                    updateItem({
                        itemId: row.item.id,
                        updates: { description: finalDesc },
                    });
                    appliedCount++;
                }
            }

            if (shouldSave) {
                await saveMenuByResId();
                notification.success(`Applied & saved ${appliedCount} description${appliedCount !== 1 ? "s" : ""}!`, {
                    duration: 4000,
                });
            } else {
                notification.success(`Applied ${appliedCount} description${appliedCount !== 1 ? "s" : ""} to editor!`, {
                    duration: 3500,
                });
            }

            setJsonInput("");
            setEditedDescriptions({});
            onClose();
        } catch (err) {
            notification.error(err?.message || "Failed to save descriptions.");
        } finally {
            setIsSaving(false);
        }
    };

    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            setJsonInput(String(ev.target?.result || ""));
        };
        reader.readAsText(file);
        e.target.value = "";
    };

    const applyAndTriggerPetpooja = async () => {
        if (!onTriggerPetpooja) return;
        const rowsToApply = matchResult.matched.filter((r) => selectedIds.has(r.item.id));
        if (rowsToApply.length === 0) {
            notification.error("No descriptions selected to trigger.");
            return;
        }

        setIsTriggering(true);
        try {
            const overrideMap = new Map();
            for (const row of rowsToApply) {
                const finalDesc = (editedDescriptions[row.item.id] ?? row.newDescription ?? "").trim();
                overrideMap.set(row.item.id, finalDesc);
                if (finalDesc !== (row.item.description || "").trim()) {
                    updateItem({
                        itemId: row.item.id,
                        updates: { description: finalDesc },
                    });
                }
            }

            const updatedItems = (allItems || []).map((item) => ({
                id: item.id,
                name: item.name,
                description: overrideMap.has(item.id)
                    ? overrideMap.get(item.id)
                    : (item.description || ""),
            }));

            setJsonInput("");
            setEditedDescriptions({});
            onClose();
            await onTriggerPetpooja(updatedItems);
        } catch (err) {
            notification.error(err?.message || "Failed to trigger descriptions to Petpooja.");
        } finally {
            setIsTriggering(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-lg">
                        <Code2 className="h-5 w-5 text-primary" />
                        Import Descriptions from Gemini JSON
                    </DialogTitle>
                    <DialogDescription>
                        Copy the prompt for Gemini, upload your customer&apos;s PDF/image there, paste the returned JSON below, review matched descriptions, and save.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto space-y-4 pr-1">
                    {/* Step 1: Prompt Copy */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-slate-50/80 p-3">
                        <div className="flex items-center gap-2 text-xs text-slate-600">
                            <Sparkles className="h-4 w-4 text-purple-600 shrink-0" />
                            <span>
                                <strong>Step 1:</strong> Copy prompt &amp; ask Gemini with your customer&apos;s PDF/image
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleCopyPrompt(true)}
                                className="h-8 text-xs gap-1.5 bg-white"
                            >
                                {copiedType === "with-items" ? (
                                    <Check className="h-3.5 w-3.5 text-green-600" />
                                ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                )}
                                Copy Prompt (with {allItems.length} item names)
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => handleCopyPrompt(false)}
                                className="h-8 text-xs gap-1.5"
                            >
                                {copiedType === "generic" ? (
                                    <Check className="h-3.5 w-3.5 text-green-600" />
                                ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                )}
                                Generic Prompt
                            </Button>
                        </div>
                    </div>

                    {/* Step 2: Paste or Upload JSON */}
                    <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-semibold text-slate-700">
                                Step 2: Paste or Upload JSON Output
                            </label>
                            <div className="flex items-center gap-2">
                                <span className="text-[11px] text-slate-400">
                                    Supports [{"{ name, description }"}], {"{ \"Item\": \"Desc\" }"}, or full menu JSON
                                </span>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept=".json,application/json"
                                    className="hidden"
                                    onChange={handleFileUpload}
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="h-7 text-xs gap-1.5 bg-white"
                                >
                                    <FileUp className="h-3.5 w-3.5" />
                                    Upload .json
                                </Button>
                            </div>
                        </div>
                        <textarea
                            value={jsonInput}
                            onChange={(e) => setJsonInput(e.target.value)}
                            placeholder={`[\n  { "name": "Paneer Tikka", "description": "Chargrilled cottage cheese cubes marinated in spices." }\n]`}
                            className="w-full h-32 rounded-lg border bg-white p-3 font-mono text-xs outline-none focus:border-primary resize-y"
                        />
                        {parsedState.error && (
                            <p className="flex items-center gap-1.5 text-xs text-red-600 font-medium">
                                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                Invalid JSON: {parsedState.error}
                            </p>
                        )}
                    </div>

                    {/* Step 3: Mapping Preview */}
                    {parsedState.entries.length > 0 && (
                        <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-3 text-xs">
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        {matchResult.matched.length} matched
                                    </span>
                                    {matchResult.unmatched.length > 0 && (
                                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                            <AlertCircle className="h-3.5 w-3.5" />
                                            {matchResult.unmatched.length} unmatched
                                        </span>
                                    )}
                                    <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={overwriteExisting}
                                            onChange={(e) => setOverwriteExisting(e.target.checked)}
                                            className="rounded border-slate-300"
                                        />
                                        Overwrite existing descriptions
                                    </label>
                                </div>

                                <div className="flex items-center gap-2">
                                    <div className="relative">
                                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                                        <Input
                                            value={previewFilter}
                                            onChange={(e) => setPreviewFilter(e.target.value)}
                                            placeholder="Filter preview..."
                                            className="h-7 pl-7 text-xs w-44"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleSelectAll}
                                        className="text-xs text-primary hover:underline font-medium cursor-pointer"
                                    >
                                        Select all
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleDeselectAll}
                                        className="text-xs text-slate-500 hover:underline cursor-pointer"
                                    >
                                        None
                                    </button>
                                </div>
                            </div>

                            {filteredMatched.length > 0 ? (
                                <div className="border rounded-lg overflow-hidden max-h-64 overflow-y-auto bg-white">
                                    <table className="w-full text-left text-xs">
                                        <thead className="bg-slate-50 border-b text-slate-500 sticky top-0 z-10">
                                            <tr>
                                                <th className="p-2 w-8"></th>
                                                <th className="p-2 w-1/3">Menu Item</th>
                                                <th className="p-2">Mapped Description</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y">
                                            {filteredMatched.map((row) => {
                                                const checked = selectedIds.has(row.item.id);
                                                const currentDesc = (row.item.description || "").trim();
                                                const value = editedDescriptions[row.item.id] ?? row.newDescription;
                                                return (
                                                    <tr key={row.item.id} className={checked ? "bg-primary/[0.02]" : "opacity-60"}>
                                                        <td className="p-2 align-top">
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => toggleRow(row.item.id)}
                                                                className="mt-1 rounded border-slate-300 cursor-pointer"
                                                            />
                                                        </td>
                                                        <td className="p-2 align-top">
                                                            <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                                <span>{row.item.name}</span>
                                                                <span
                                                                    className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                                                                        row.matchType === "exact"
                                                                            ? "bg-emerald-50 text-emerald-700"
                                                                            : "bg-amber-50 text-amber-700"
                                                                    }`}
                                                                >
                                                                    {row.matchType === "exact" ? "Exact" : `Fuzzy (${row.sourceName})`}
                                                                </span>
                                                            </div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">
                                                                {row.item._parentCategoryName} &gt; {row.item._parentSubCategoryName}
                                                            </div>
                                                            {currentDesc && (
                                                                <div className="text-[10px] text-slate-400 mt-1 line-clamp-2">
                                                                    Current: {currentDesc}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="p-2 align-top">
                                                            <textarea
                                                                value={value}
                                                                onChange={(e) =>
                                                                    setEditedDescriptions((prev) => ({
                                                                        ...prev,
                                                                        [row.item.id]: e.target.value,
                                                                    }))
                                                                }
                                                                rows={2}
                                                                className="w-full border rounded px-2 py-1 text-xs outline-none focus:border-primary resize-y bg-white"
                                                            />
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div className="border rounded-lg p-4 text-center text-xs text-slate-500 bg-slate-50">
                                    No menu items matched the pasted JSON.
                                </div>
                            )}

                            {matchResult.unmatched.length > 0 && (
                                <details className="text-xs text-amber-800 bg-amber-50/70 border border-amber-200 rounded-lg p-2.5">
                                    <summary className="font-semibold cursor-pointer">
                                        {matchResult.unmatched.length} unmatched item{matchResult.unmatched.length !== 1 ? "s" : ""} from JSON (click to view)
                                    </summary>
                                    <ul className="mt-2 space-y-1 max-h-28 overflow-y-auto text-[11px]">
                                        {matchResult.unmatched.map((u, idx) => (
                                            <li key={`${u.name}-${idx}`} className="truncate">
                                                <strong>{u.name}:</strong> {u.description}
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                        </div>
                    )}
                </div>

                <DialogFooter className="border-t pt-3 gap-2">
                    <Button type="button" variant="outline" onClick={onClose} disabled={isSaving || isTriggering}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => applyUpdates(false)}
                        disabled={selectedIds.size === 0 || isSaving || isTriggering}
                    >
                        Apply to Editor ({selectedIds.size})
                    </Button>
                    {activePlatform === "petpooja" && onTriggerPetpooja ? (
                        <>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => applyUpdates(true)}
                                disabled={selectedIds.size === 0 || isSaving || isTriggering}
                                className="gap-1.5"
                            >
                                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                                {isSaving ? "Saving..." : `Save Only (${selectedIds.size})`}
                            </Button>
                            <Button
                                type="button"
                                onClick={applyAndTriggerPetpooja}
                                disabled={selectedIds.size === 0 || isSaving || isTriggering}
                                className="gap-1.5 bg-orange-600 hover:bg-orange-700 text-white"
                            >
                                {isTriggering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                                {isTriggering ? "Triggering..." : `Apply & Trigger Petpooja (${selectedIds.size})`}
                            </Button>
                        </>
                    ) : (
                        <Button
                            type="button"
                            onClick={() => applyUpdates(true)}
                            disabled={selectedIds.size === 0 || isSaving}
                            className="gap-1.5"
                        >
                            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                            {isSaving ? "Saving..." : `Apply & Save (${selectedIds.size})`}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
