"use client";

import { useState, useRef, useMemo, useEffect } from "react";
import { useSelector } from "react-redux";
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
    FolderOpen,
    CheckCircle2,
    AlertCircle,
    Upload,
    Search,
    ImageIcon,
    Loader2,
} from "lucide-react";
import { matchMenuWithDriveFiles } from "@/services/driveMatchService";
import { queueImageUpload } from "@/services/imageQueueService";
import useNotification from "@/store/hooks/useNotification";

const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|avif|gif)$/i;

export default function FolderImportModal({
    isOpen,
    onClose,
    allItems = [],
    updateItem,
}) {
    const activeResId = useSelector((state) => state.menu.activeResId);
    const activePlatform = useSelector((state) => state.menu.activePlatform);
    const notification = useNotification();
    const folderInputRef = useRef(null);

    const [folderFiles, setFolderFiles] = useState([]); // [{ id, name, file, previewUrl }]
    const [onlyMissing, setOnlyMissing] = useState(true);
    const [threshold, setThreshold] = useState(0.85);
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [chosenFileOverrides, setChosenFileOverrides] = useState({});
    const [searchFilter, setSearchFilter] = useState("");
    const [isUploading, setIsUploading] = useState(false);

    // Revoke object URLs on unmount or when folderFiles change
    useEffect(() => {
        return () => {
            folderFiles.forEach((f) => {
                if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
            });
        };
    }, [folderFiles]);

    const handleFolderSelect = (e) => {
        const picked = Array.from(e.target.files || []);
        const imageFiles = picked
            .filter((file) => file.type?.startsWith("image/") || IMAGE_EXT_RE.test(file.name))
            .map((file, idx) => ({
                id: `${file.name}-${file.size}-${idx}`,
                name: file.name,
                relativePath: file.webkitRelativePath || file.name,
                file,
                previewUrl: URL.createObjectURL(file),
            }));

        if (imageFiles.length === 0) {
            notification.error("No image files found in the selected folder.");
            return;
        }

        setFolderFiles(imageFiles);
        setChosenFileOverrides({});
        notification.success(`Loaded ${imageFiles.length} image${imageFiles.length !== 1 ? "s" : ""} from folder.`);
        e.target.value = "";
    };

    const targetItems = useMemo(() => {
        if (!onlyMissing) return allItems;
        return allItems.filter((item) => {
            const m = item?.media?.[0];
            const hasUrl = Boolean(
                m?.sourceUrl ||
                    m?.thumbUrl ||
                    m?.url ||
                    item?.image_url ||
                    (typeof item?.image === "string" ? item.image : item?.image?.url)
            );
            return !hasUrl;
        });
    }, [allItems, onlyMissing]);

    const matchResult = useMemo(() => {
        if (folderFiles.length === 0 || targetItems.length === 0) {
            return { matched: [], unmatched: targetItems };
        }
        return matchMenuWithDriveFiles(targetItems, folderFiles, threshold);
    }, [targetItems, folderFiles, threshold]);

    // Auto-select all matched items when matches update
    useEffect(() => {
        setSelectedIds(new Set(matchResult.matched.map((m) => m.item.id)));
    }, [matchResult.matched]);

    const filteredMatched = useMemo(() => {
        const q = searchFilter.trim().toLowerCase();
        if (!q) return matchResult.matched;
        return matchResult.matched.filter(
            (m) =>
                m.item.name?.toLowerCase().includes(q) ||
                m.bestFile?.name?.toLowerCase().includes(q)
        );
    }, [matchResult.matched, searchFilter]);

    const toggleRow = (itemId) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(itemId)) next.delete(itemId);
            else next.add(itemId);
            return next;
        });
    };

    const handleApplyUploads = async () => {
        const toUpload = matchResult.matched.filter((m) => selectedIds.has(m.item.id));
        if (toUpload.length === 0) {
            notification.error("No matched items selected.");
            return;
        }

        setIsUploading(true);
        try {
            for (const entry of toUpload) {
                const chosenId = chosenFileOverrides[entry.item.id];
                const chosenCandidate = chosenId
                    ? entry.allCandidates?.find((c) => c.file.id === chosenId)?.file
                    : entry.bestFile;
                const fileObj = chosenCandidate?.file || entry.bestFile?.file;
                if (!fileObj) continue;

                queueImageUpload({
                    itemId: entry.item.id,
                    itemName: entry.item.name,
                    fileOrUrl: fileObj,
                    activePlatform,
                    activeResId,
                    onSuccess: (mediaArray) => {
                        if (updateItem && mediaArray) {
                            updateItem({ itemId: entry.item.id, updates: { media: mediaArray } });
                        }
                    },
                });
            }

            notification.success(`Queued ${toUpload.length} folder image${toUpload.length !== 1 ? "s" : ""} for upload!`, {
                duration: 4000,
            });
            onClose();
        } finally {
            setIsUploading(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-lg">
                        <FolderOpen className="h-5 w-5 text-sky-600" />
                        Import Images from Folder
                    </DialogTitle>
                    <DialogDescription>
                        Select a local folder of dish photos. Files are matched to your menu items by filename and uploaded automatically.
                    </DialogDescription>
                </DialogHeader>

                <input
                    ref={folderInputRef}
                    type="file"
                    webkitdirectory=""
                    directory=""
                    multiple
                    accept="image/*"
                    onChange={handleFolderSelect}
                    className="hidden"
                />

                <div className="flex-1 overflow-y-auto space-y-4 pr-1">
                    {/* Picker + Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-slate-50/80 p-3.5">
                        <div className="flex items-center gap-3">
                            <Button
                                type="button"
                                onClick={() => folderInputRef.current?.click()}
                                className="gap-2 bg-sky-600 hover:bg-sky-700 text-white"
                            >
                                <FolderOpen className="h-4 w-4" />
                                {folderFiles.length > 0 ? "Change Folder" : "Choose Folder"}
                            </Button>
                            <div className="text-xs text-slate-600">
                                {folderFiles.length > 0 ? (
                                    <span>
                                        <strong>{folderFiles.length}</strong> image{folderFiles.length !== 1 ? "s" : ""} loaded
                                    </span>
                                ) : (
                                    <span>Pick a folder containing dish photos (JPG, PNG, WebP, AVIF)</span>
                                )}
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs">
                            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={onlyMissing}
                                    onChange={(e) => setOnlyMissing(e.target.checked)}
                                    className="rounded border-slate-300"
                                />
                                Only items without image
                            </label>
                            <div className="flex items-center gap-2">
                                <span className="text-slate-600 font-medium">
                                    Match: {Math.round(threshold * 100)}%
                                </span>
                                <input
                                    type="range"
                                    min={70}
                                    max={100}
                                    step={5}
                                    value={Math.round(threshold * 100)}
                                    onChange={(e) => setThreshold(Number(e.target.value) / 100)}
                                    className="w-24 accent-sky-600 cursor-pointer"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Results */}
                    {folderFiles.length > 0 && (
                        <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        {matchResult.matched.length} matched
                                    </span>
                                    <span className="inline-flex items-center gap-1 font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                                        <AlertCircle className="h-3.5 w-3.5" />
                                        {matchResult.unmatched.length} unmatched items
                                    </span>
                                </div>

                                <div className="flex items-center gap-2">
                                    <div className="relative">
                                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                                        <Input
                                            value={searchFilter}
                                            onChange={(e) => setSearchFilter(e.target.value)}
                                            placeholder="Filter matches..."
                                            className="h-7 pl-7 text-xs w-44"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedIds(new Set(filteredMatched.map((m) => m.item.id)))}
                                        className="text-xs text-primary hover:underline font-medium cursor-pointer"
                                    >
                                        Select all
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedIds(new Set())}
                                        className="text-xs text-slate-500 hover:underline cursor-pointer"
                                    >
                                        None
                                    </button>
                                </div>
                            </div>

                            {filteredMatched.length > 0 ? (
                                <div className="border rounded-lg overflow-hidden max-h-80 overflow-y-auto bg-white">
                                    <table className="w-full text-left text-xs">
                                        <thead className="bg-slate-50 border-b text-slate-500 sticky top-0 z-10">
                                            <tr>
                                                <th className="p-2 w-8"></th>
                                                <th className="p-2 w-14">Photo</th>
                                                <th className="p-2">Menu Item</th>
                                                <th className="p-2">Matched File</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y">
                                            {filteredMatched.map((m) => {
                                                const checked = selectedIds.has(m.item.id);
                                                const overrideId = chosenFileOverrides[m.item.id];
                                                const activeFile = overrideId
                                                    ? m.allCandidates?.find((c) => c.file.id === overrideId)?.file || m.bestFile
                                                    : m.bestFile;
                                                const pct = Math.round((m.score || 0) * 100);

                                                return (
                                                    <tr key={m.item.id} className={checked ? "bg-sky-50/30" : "opacity-60"}>
                                                        <td className="p-2">
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => toggleRow(m.item.id)}
                                                                className="rounded border-slate-300 cursor-pointer"
                                                            />
                                                        </td>
                                                        <td className="p-2">
                                                            {activeFile?.previewUrl ? (
                                                                <img
                                                                    src={activeFile.previewUrl}
                                                                    alt={activeFile.name}
                                                                    className="w-10 h-10 rounded-md object-cover border"
                                                                />
                                                            ) : (
                                                                <div className="w-10 h-10 rounded-md bg-slate-100 flex items-center justify-center text-slate-400">
                                                                    <ImageIcon className="h-4 w-4" />
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="p-2">
                                                            <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                                <span>{m.item.name}</span>
                                                                <span
                                                                    className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                                                                        pct === 100
                                                                            ? "bg-emerald-50 text-emerald-700"
                                                                            : "bg-sky-50 text-sky-700"
                                                                    }`}
                                                                >
                                                                    {pct}%
                                                                </span>
                                                            </div>
                                                            <div className="text-[10px] text-slate-400 mt-0.5">
                                                                {m.item._parentCategoryName} &gt; {m.item._parentSubCategoryName}
                                                            </div>
                                                        </td>
                                                        <td className="p-2">
                                                            {m.allCandidates?.length > 1 ? (
                                                                <select
                                                                    value={activeFile?.id || ""}
                                                                    onChange={(e) =>
                                                                        setChosenFileOverrides((prev) => ({
                                                                            ...prev,
                                                                            [m.item.id]: e.target.value,
                                                                        }))
                                                                    }
                                                                    className="w-full max-w-[260px] border rounded px-2 py-1 text-xs bg-white"
                                                                >
                                                                    {m.allCandidates.map((c) => (
                                                                        <option key={c.file.id} value={c.file.id}>
                                                                            {c.file.name} ({Math.round(c.score * 100)}%)
                                                                        </option>
                                                                    ))}
                                                                </select>
                                                            ) : (
                                                                <span className="text-slate-700 font-mono text-[11px] truncate block max-w-[260px]" title={activeFile?.relativePath}>
                                                                    {activeFile?.name}
                                                                </span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div className="border rounded-lg p-5 text-center text-xs text-slate-500 bg-slate-50">
                                    No filenames matched at {Math.round(threshold * 100)}%. Try lowering the match slider.
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <DialogFooter className="border-t pt-3 gap-2">
                    <Button type="button" variant="outline" onClick={onClose} disabled={isUploading}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        onClick={handleApplyUploads}
                        disabled={selectedIds.size === 0 || isUploading}
                        className="gap-1.5 bg-sky-600 hover:bg-sky-700 text-white"
                    >
                        {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                        {isUploading ? "Queueing..." : `Upload Matched (${selectedIds.size})`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
