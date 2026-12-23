import React, { useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import useNotification from "@/store/hooks/useNotification";
import { importMenuJsonItems } from "@/store/slice/menuSlice";
import {
    CheckCircle2,
    Code2,
    FileUp,
    Filter,
    FolderTree,
    Layers,
    SkipForward,
    AlertCircle,
    ChevronDown,
    ChevronRight,
} from "lucide-react";

const MENU_PARSER_PROMPT = `You are an expert restaurant menu parser. I will upload a restaurant menu (image or PDF).

Your task is to extract ALL items from the menu and return them as a JSON array of categories.

RULES:
1. Each category must have a "name" and a "sub_category" array.
2. Each sub_category must have a "name" and an "items" array.
3. If no clear sub-categories exist, set sub_category name same as category name.
4. Each item must have:
   - "name": Item name (proper title case, e.g. "Paneer Tikka" not "PANEER TIKKA")
   - "base_price": Number (e.g. 249). If item has variants, set base_price to the lowest variant price.
   - "description": Description if present, otherwise empty string ""
   - "is_veg": "VEG", "NON_VEG", or "EGG"
   - "variants": Array of variant groups. Only if the item has multiple sizes/portions.

5. VARIANT RULES:
   - Only create variants when an item has 2+ options (e.g. Half/Full, Small/Medium/Large, 2 Pcs/4 Pcs).
   - Each variant group must have "property_name" (e.g. "Portion", "Size") and "options" array.
   - Each option must have "name" and "price" (as number).
   - If an item has only ONE size (e.g. "6 Pcs 249"), do NOT create variants. Just put it in the item name like "Chicken Tikka - [6 Pcs]" with base_price 249.
   - For Momos: variants should only be based on pieces (2 pcs/4 pcs) or portion (half/full). Do NOT club fry/steam/tandoori as variants — keep them as separate items.

6. CATEGORY RULES:
   - Use categories exactly as printed on the menu.
   - If the menu lacks clear category headers (just a flat list), group the items into logical standard categories (e.g., "Starters", "Main Course", "Breads", "Beverages", "Desserts").
   - DO NOT group everything under a single generic category like "Menu" or "Food".
   - Never use item names as category names.
   - "Combo 1", "Combo 2" etc. are ITEMS under a "Combos" category, not separate categories.

7. Chaap items (Soya Chaap, Malai Chaap, Afghani Chaap) are always "VEG".
8. Never confuse item serial numbers, codes, or calorie counts with prices.
9. Preserve natural dish name order: "Shahi Paneer" not "Paneer Shahi", "Butter Chicken" not "Chicken Butter".

RETURN ONLY a valid JSON array. No explanation, no markdown. Example:

[
  {
    "name": "Starters",
    "sub_category": [
      {
        "name": "Veg Starters",
        "items": [
          {
            "name": "Paneer Tikka",
            "base_price": 249,
            "description": "Cottage cheese marinated in spices",
            "is_veg": "VEG",
            "variants": []
          },
          {
            "name": "Hara Bhara Kebab",
            "base_price": 120,
            "description": "",
            "is_veg": "VEG",
            "variants": [
              {
                "property_name": "Portion",
                "options": [
                  { "name": "Half", "price": 120 },
                  { "name": "Full", "price": 220 }
                ]
              }
            ]
          }
        ]
      }
    ]
  }
]`;

const normalizeName = (val) =>
    String(val || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");

const cleanTitle = (str) => {
    if (!str || typeof str !== "string") return "";
    return str
        .replace(/\s*\([^)]*\)/g, "")
        .replace(/\s*\[[^\]]*\]/g, "")
        .trim();
};

const normalizeTitle = (str) => {
    if (!str || typeof str !== "string") return "";
    return str
        .toLowerCase()
        .trim()
        .replace(/['"’]/g, "")
        .replace(/[^a-z0-9]/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
};

const levenshteinDistance = (s1, s2) => {
    const m = s1.length;
    const n = s2.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            if (s1[i - 1] === s2[j - 1]) {
                dp[i][j] = dp[i - 1][j - 1];
            } else {
                dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
            }
        }
    }
    return dp[m][n];
};

const getMatchScore = (itemName, candidateTitle, minThreshold = 0.75) => {
    if (!itemName || !candidateTitle) return 0;
    const s1 = String(itemName).toLowerCase().trim();
    const s2 = String(candidateTitle).toLowerCase().trim();

    if (s1 === s2) return 1.0;

    const norm1 = normalizeTitle(s1);
    const norm2 = normalizeTitle(s2);
    if (norm1 && norm1 === norm2) return 1.0;

    const cleanNorm1 = normalizeTitle(cleanTitle(s1));
    const cleanNorm2 = normalizeTitle(cleanTitle(s2));
    if (cleanNorm1 && cleanNorm2 && cleanNorm1 === cleanNorm2) return 0.98;

    const maxLen = Math.max(norm1.length, norm2.length);
    let levSim = 0;
    if (maxLen > 0) {
        const distance = levenshteinDistance(norm1, norm2);
        levSim = (maxLen - distance) / maxLen;
    }

    let cleanLevSim = 0;
    if (cleanNorm1 && cleanNorm2) {
        const cleanMaxLen = Math.max(cleanNorm1.length, cleanNorm2.length);
        if (cleanMaxLen >= 3) {
            const cleanDistance = levenshteinDistance(cleanNorm1, cleanNorm2);
            cleanLevSim = (cleanMaxLen - cleanDistance) / cleanMaxLen;
        }
    }

    const targetA = cleanNorm1 || norm1;
    const targetB = cleanNorm2 || norm2;
    const wordsA = targetA.split(/\s+/).filter((w) => w.length > 1);
    const wordsB = targetB.split(/\s+/).filter((w) => w.length > 1);

    let tokenSim = 0;
    let containmentScore = 0;

    if (wordsA.length > 0 && wordsB.length > 0) {
        const setA = new Set(wordsA);
        const setB = new Set(wordsB);
        let intersection = 0;

        for (const w of setA) {
            if (setB.has(w)) {
                intersection++;
            } else {
                for (const wb of setB) {
                    if (Math.abs(w.length - wb.length) <= 1 && w.length >= 4) {
                        if (levenshteinDistance(w, wb) <= 1) {
                            intersection += 0.9;
                            break;
                        }
                    }
                }
            }
        }

        tokenSim = (2 * intersection) / (wordsA.length + wordsB.length);

        const minWords = Math.min(wordsA.length, wordsB.length);
        const maxWords = Math.max(wordsA.length, wordsB.length);
        const containmentRatio = intersection / minWords;

        if (containmentRatio >= 0.99 && minWords >= 2) {
            containmentScore = 0.82 + (minWords / maxWords) * 0.15;
        } else if (containmentRatio >= 0.8 && minWords >= 2) {
            containmentScore = 0.75 * containmentRatio;
        }
    }

    const bestScore = Math.max(levSim, cleanLevSim, tokenSim, containmentScore);
    if (bestScore >= minThreshold) {
        return Math.min(1.0, Number(bestScore.toFixed(3)));
    }
    return 0;
};

function stripCodeFences(raw) {
    const trimmed = String(raw || "").trim();
    const fenceMatch = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
    return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function groupFlatItems(flatItems) {
    const catMap = {};
    flatItems.forEach((item) => {
        const catName = String(item.category || item.categoryName || item.category_name || "Uncategorized").trim() || "Uncategorized";
        const subName = String(item.sub_category || item.subCategory || item.subCategoryName || item.sub_category_name || catName).trim() || catName;
        if (!catMap[catName]) catMap[catName] = {};
        if (!catMap[catName][subName]) catMap[catName][subName] = [];
        catMap[catName][subName].push(item);
    });
    return Object.entries(catMap).map(([catName, subs]) => ({
        name: catName,
        sub_category: Object.entries(subs).map(([subName, items]) => ({
            name: subName,
            items,
        })),
    }));
}

function extractCategoriesFromJson(json) {
    let rawCategories = [];

    if (Array.isArray(json)) {
        if (json.length > 0 && (json[0].sub_category || json[0].subCategories || json[0].items)) {
            rawCategories = json;
        } else {
            rawCategories = groupFlatItems(json);
        }
    } else if (json && typeof json === "object") {
        if (Array.isArray(json.menu)) {
            rawCategories = json.menu;
        } else if (Array.isArray(json.categories)) {
            rawCategories = json.categories;
        } else if (Array.isArray(json.items)) {
            rawCategories = groupFlatItems(json.items);
        } else if (Array.isArray(json.chain_outputs?.normalized_menu?.category)) {
            rawCategories = json.chain_outputs.normalized_menu.category;
        }
    }

    return rawCategories
        .map((cat) => {
            const catName = String(cat.name || cat.category_name || cat.categoryName || "Uncategorized").trim() || "Uncategorized";
            const rawSubs = Array.isArray(cat.sub_category)
                ? cat.sub_category
                : Array.isArray(cat.subCategories)
                    ? cat.subCategories
                    : Array.isArray(cat.items)
                        ? [{ name: catName, items: cat.items }]
                        : [];

            const sub_category = rawSubs
                .map((sub) => {
                    const subName = String(sub.name || sub.sub_category_name || sub.subCategoryName || catName).trim() || catName;
                    const items = (Array.isArray(sub.items) ? sub.items : []).map((item) => ({
                        ...item,
                        name: String(item.name || item.item_name || item.itemName || "").trim(),
                    })).filter((item) => item.name);
                    return { ...sub, name: subName, items };
                })
                .filter((sub) => sub.items.length > 0);

            return { ...cat, name: catName, sub_category };
        })
        .filter((cat) => cat.sub_category.length > 0);
}

function normalizeImportedItem(item) {
    const genId = () => `temp-${crypto.randomUUID()}`;
    const priceVal = Number(
        item.base_price !== undefined && item.base_price !== null && item.base_price !== ""
            ? item.base_price
            : (item.price ?? 0)
    );
    return {
        ...item,
        id: genId(),
        price: priceVal,
        base_price: priceVal,
        min_price: priceVal,
        max_price: priceVal,
        is_veg: item.is_veg || "VEG",
        description: item.description || "",
        variants: (item.variants || []).map((v) => ({
            ...v,
            property_id: genId(),
            options: (v.options || []).map((opt) => ({
                ...opt,
                option_name: opt.option_name || opt.name || "",
                option_id: genId(),
                variant_id: genId(),
                price: Number(opt.price ?? 0),
            })),
        })),
        addons: item.addons || [],
        media: item.media || [],
        packing_charges: item.packing_charges ?? 0,
    };
}

export default function UploadMenuEditor() {
    const dispatch = useDispatch();
    const notification = useNotification();
    const menuData = useSelector((state) => state.menu.menuData);
    const fileInputRef = useRef(null);

    const [jsonText, setJsonText] = useState("");
    const [skipExisting, setSkipExisting] = useState(true);
    const [similarityThreshold, setSimilarityThreshold] = useState(75);
    const [showSkipped, setShowSkipped] = useState(false);
    const [deselectedKeys, setDeselectedKeys] = useState(() => new Set());
    const [forceIncludeKeys, setForceIncludeKeys] = useState(() => new Set());
    const [collapsedCats, setCollapsedCats] = useState(() => new Set());
    const [jsonImportResult, setJsonImportResult] = useState(null);

    // Index existing non-deleted items, categories, and subcategories in current menu
    const existingMenuIndex = useMemo(() => {
        const itemNames = new Set();
        const itemNamesList = [];
        const catNames = new Set();
        const subNamesByCat = new Map();

        (menuData || []).forEach((cat) => {
            if (cat?.status === "delete") return;
            const cKey = normalizeName(cat?.name);
            if (cKey) {
                catNames.add(cKey);
                if (!subNamesByCat.has(cKey)) subNamesByCat.set(cKey, new Set());
            }
            (cat?.sub_category || []).forEach((sub) => {
                if (sub?.status === "delete") return;
                const sKey = normalizeName(sub?.name);
                if (cKey && sKey) subNamesByCat.get(cKey).add(sKey);
                (sub?.items || []).forEach((item) => {
                    if (item?.status === "delete") return;
                    const iKey = normalizeName(item?.name);
                    if (iKey && !itemNames.has(iKey)) {
                        itemNames.add(iKey);
                        itemNamesList.push(String(item.name).trim());
                    }
                });
            });
        });

        return { itemNames, itemNamesList, catNames, subNamesByCat };
    }, [menuData]);

    // Parse pasted JSON and classify every item as matched (skip) or unmatched (keep)
    const parsedPreview = useMemo(() => {
        const cleaned = stripCodeFences(jsonText);
        if (!cleaned) return { status: "empty" };

        try {
            const json = JSON.parse(cleaned);
            const categories = extractCategoriesFromJson(json);

            if (categories.length === 0) {
                return { status: "error", error: "No categories or items found in the JSON. Check the format." };
            }

            const thresholdFraction = Math.max(0.5, Math.min(1.0, (similarityThreshold || 75) / 100));
            const seenInJson = new Set();
            let totalItems = 0;
            let unmatchedCount = 0;
            let skippedExistingCount = 0;
            let duplicateInJsonCount = 0;

            const annotatedCategories = categories.map((cat, cIdx) => {
                const cKey = normalizeName(cat.name);
                const catExists = existingMenuIndex.catNames.has(cKey);
                const existingSubs = existingMenuIndex.subNamesByCat.get(cKey);

                let catUnmatched = 0;
                let catSkipped = 0;

                const sub_category = cat.sub_category.map((sub, sIdx) => {
                    const sKey = normalizeName(sub.name);
                    const subExists = Boolean(existingSubs && existingSubs.has(sKey));

                    let subUnmatched = 0;
                    let subSkipped = 0;

                    const items = sub.items.map((item, iIdx) => {
                        totalItems++;
                        const iKey = normalizeName(item.name);
                        const exactExistsInMenu = existingMenuIndex.itemNames.has(iKey);

                        let matchedExistingName = null;
                        let matchPercent = 0;

                        if (exactExistsInMenu) {
                            matchedExistingName = item.name;
                            matchPercent = 100;
                        } else if (skipExisting && thresholdFraction < 1.0 && existingMenuIndex.itemNamesList.length > 0) {
                            let bestScore = 0;
                            let bestCandidate = null;
                            for (const candidateName of existingMenuIndex.itemNamesList) {
                                const score = getMatchScore(item.name, candidateName, thresholdFraction);
                                if (score > bestScore) {
                                    bestScore = score;
                                    bestCandidate = candidateName;
                                    if (bestScore >= 0.99) break;
                                }
                            }
                            if (bestScore >= thresholdFraction) {
                                matchedExistingName = bestCandidate;
                                matchPercent = Math.round(bestScore * 100);
                            }
                        }

                        const existsInMenu = Boolean(matchedExistingName);
                        const duplicateInJson = !existsInMenu && seenInJson.has(iKey);
                        if (!existsInMenu) seenInJson.add(iKey);

                        const shouldSkip = skipExisting && (existsInMenu || duplicateInJson);
                        if (shouldSkip) {
                            subSkipped++;
                            if (existsInMenu) skippedExistingCount++;
                            else duplicateInJsonCount++;
                        } else {
                            subUnmatched++;
                            unmatchedCount++;
                        }

                        const uid = `${cIdx}-${sIdx}-${iIdx}-${iKey}`;
                        return {
                            uid,
                            raw: item,
                            existsInMenu,
                            exactExistsInMenu,
                            matchedExistingName,
                            matchPercent,
                            duplicateInJson,
                            willSkip: shouldSkip,
                        };
                    });

                    catUnmatched += subUnmatched;
                    catSkipped += subSkipped;

                    return {
                        name: sub.name,
                        subExists,
                        unmatchedCount: subUnmatched,
                        skippedCount: subSkipped,
                        items,
                    };
                });

                return {
                    name: cat.name,
                    catExists,
                    unmatchedCount: catUnmatched,
                    skippedCount: catSkipped,
                    sub_category,
                };
            });

            return {
                status: "ready",
                categories: annotatedCategories,
                totalItems,
                unmatchedCount,
                skippedExistingCount,
                duplicateInJsonCount,
                totalSkipped: skippedExistingCount + duplicateInJsonCount,
            };
        } catch {
            return { status: "error", error: "Invalid JSON syntax. Please check the pasted JSON." };
        }
    }, [jsonText, existingMenuIndex, skipExisting, similarityThreshold]);

    const selectedImportCount = useMemo(() => {
        if (parsedPreview.status !== "ready") return 0;
        let count = 0;
        parsedPreview.categories.forEach((cat) => {
            cat.sub_category.forEach((sub) => {
                sub.items.forEach((entry) => {
                    const isSelected = entry.willSkip
                        ? forceIncludeKeys.has(entry.uid)
                        : !deselectedKeys.has(entry.uid);
                    if (isSelected) count++;
                });
            });
        });
        return count;
    }, [parsedPreview, deselectedKeys, forceIncludeKeys]);

    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const text = String(ev.target?.result || "");
            setJsonText(text);
            setDeselectedKeys(new Set());
            setForceIncludeKeys(new Set());
            setJsonImportResult(null);
        };
        reader.readAsText(file);
        e.target.value = "";
    };

    const toggleItemSelect = (entry) => {
        if (entry.willSkip) {
            setForceIncludeKeys((prev) => {
                const next = new Set(prev);
                if (next.has(entry.uid)) next.delete(entry.uid);
                else next.add(entry.uid);
                return next;
            });
        } else {
            setDeselectedKeys((prev) => {
                const next = new Set(prev);
                if (next.has(entry.uid)) next.delete(entry.uid);
                else next.add(entry.uid);
                return next;
            });
        }
    };

    const toggleCategoryCollapse = (catName) => {
        setCollapsedCats((prev) => {
            const next = new Set(prev);
            if (next.has(catName)) next.delete(catName);
            else next.add(catName);
            return next;
        });
    };

    const handleImportJson = () => {
        if (parsedPreview.status !== "ready") {
            notification.error(parsedPreview.error || "Please paste valid JSON content first.");
            return;
        }

        const categoriesToImport = [];
        let importedItemsCount = 0;

        parsedPreview.categories.forEach((cat) => {
            const subCatsToImport = [];
            cat.sub_category.forEach((sub) => {
                const itemsToImport = sub.items
                    .filter((entry) =>
                        entry.willSkip
                            ? forceIncludeKeys.has(entry.uid)
                            : !deselectedKeys.has(entry.uid)
                    )
                    .map((entry) => {
                        importedItemsCount++;
                        return normalizeImportedItem(entry.raw);
                    });

                if (itemsToImport.length > 0) {
                    subCatsToImport.push({
                        name: sub.name,
                        items: itemsToImport,
                    });
                }
            });

            if (subCatsToImport.length > 0) {
                categoriesToImport.push({
                    name: cat.name,
                    sub_category: subCatsToImport,
                });
            }
        });

        if (importedItemsCount === 0) {
            notification.info("No unmatched items selected to import.");
            return;
        }

        dispatch(importMenuJsonItems({ categories: categoriesToImport }));

        setJsonImportResult({
            categories: categoriesToImport.length,
            items: importedItemsCount,
            skipped: parsedPreview.totalSkipped,
        });
        notification.success(
            `Added ${importedItemsCount} unmatched items across ${categoriesToImport.length} categories` +
            (parsedPreview.totalSkipped > 0 ? ` (${parsedPreview.totalSkipped} existing skipped)` : "") +
            "."
        );
        setJsonText("");
        setDeselectedKeys(new Set());
        setForceIncludeKeys(new Set());
    };

    return (
        <div className="flex-1 overflow-auto bg-gray-50/50 p-6 flex flex-col relative">
            <div className="mb-6 flex justify-between items-start">
                <div>
                    <h2 className="text-xl font-bold text-gray-800">Upload Menu Data (JSON)</h2>
                    <p className="text-sm text-gray-500 mt-1">
                        Paste menu JSON or upload a `.json` file. Automatically keeps unmatched items in their JSON categories &amp; subcategories while skipping items already in your menu.
                    </p>
                </div>
            </div>

            <div className="flex flex-col flex-1 mx-auto w-full gap-4 overflow-y-auto">
                {/* Step 1: Copy Prompt */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-2.5">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-primary text-white text-xs font-bold flex items-center justify-center">1</span>
                            <h3 className="text-sm font-bold text-gray-800">Copy the AI Prompt</h3>
                        </div>
                        <button
                            onClick={() => {
                                navigator.clipboard.writeText(MENU_PARSER_PROMPT);
                                notification.success("Prompt copied to clipboard!");
                            }}
                            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors flex items-center gap-1.5"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                            Copy Prompt
                        </button>
                    </div>
                    <p className="text-xs text-gray-500">
                        Click &quot;Copy Prompt&quot; to copy a pre-built prompt that tells Gemini exactly how to format the menu JSON with categories, subcategories, variants, and veg/non-veg tags.
                    </p>
                </div>

                {/* Step 2: Open Gemini */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-primary text-white text-xs font-bold flex items-center justify-center">2</span>
                            <h3 className="text-sm font-bold text-gray-800">Upload menu to Gemini</h3>
                        </div>
                        <button
                            onClick={() => window.open("https://gemini.google.com/app", "_blank")}
                            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors flex items-center gap-1.5"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                            Open Gemini
                        </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-2">
                        Paste the prompt in Gemini, upload your menu image/PDF, and copy the JSON output.
                    </p>
                </div>

                {/* Step 3: Paste JSON & Preview */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-col flex-1 gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-primary text-white text-xs font-bold flex items-center justify-center">3</span>
                            <h3 className="text-sm font-bold text-gray-800">Paste JSON or Upload File</h3>
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept=".json,application/json"
                                className="hidden"
                                onChange={handleFileUpload}
                            />
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 transition-colors flex items-center gap-1.5"
                            >
                                <FileUp className="w-3.5 h-3.5" />
                                Upload .json
                            </button>
                        </div>
                    </div>

                    <textarea
                        className="w-full p-3 border border-gray-300 rounded-xl resize-y focus:ring-2 focus:ring-primary focus:border-transparent outline-none bg-gray-50 text-xs font-mono min-h-[140px] max-h-[260px]"
                        placeholder="Paste the JSON output from Gemini here..."
                        value={jsonText}
                        onChange={(e) => {
                            setJsonText(e.target.value);
                            setDeselectedKeys(new Set());
                            setForceIncludeKeys(new Set());
                            setJsonImportResult(null);
                        }}
                    />

                    {/* Mode & Similarity Threshold */}
                    <div className="flex flex-col gap-2.5 px-3.5 py-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="flex items-center gap-2.5 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={skipExisting}
                                    onChange={(e) => setSkipExisting(e.target.checked)}
                                    className="w-4 h-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                                />
                                <span className="text-xs font-semibold text-gray-800 flex items-center gap-1.5">
                                    <Filter className="w-3.5 h-3.5 text-emerald-600" />
                                    Keep unmatched items only (skip items already in menu)
                                </span>
                            </label>
                            <span className="text-[11px] text-gray-500">
                                Preserves exact category &amp; subcategory structure from JSON
                            </span>
                        </div>

                        {skipExisting && (
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                                <div className="flex items-center gap-2">
                                    <span className="text-[11px] font-semibold text-gray-700">
                                        Skip if similarity ≥
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-bold">
                                        {similarityThreshold}%{similarityThreshold === 100 ? " (Exact)" : " (Fuzzy)"}
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <input
                                        type="range"
                                        min={60}
                                        max={100}
                                        step={5}
                                        value={similarityThreshold}
                                        onChange={(e) => {
                                            setSimilarityThreshold(Number(e.target.value));
                                            setForceIncludeKeys(new Set());
                                        }}
                                        className="w-28 accent-amber-600 cursor-pointer"
                                    />
                                    <div className="flex items-center gap-1">
                                        {[70, 75, 80, 90, 100].map((preset) => (
                                            <button
                                                key={preset}
                                                type="button"
                                                onClick={() => {
                                                    setSimilarityThreshold(preset);
                                                    setForceIncludeKeys(new Set());
                                                }}
                                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                                    similarityThreshold === preset
                                                        ? "bg-amber-600 text-white border-amber-600"
                                                        : "bg-white text-gray-600 border-gray-200 hover:bg-gray-100"
                                                }`}
                                            >
                                                {preset === 100 ? "Exact" : `${preset}%`}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Error banner */}
                    {parsedPreview.status === "error" && (
                        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>{parsedPreview.error}</span>
                        </div>
                    )}

                    {/* Live Diff Preview */}
                    {parsedPreview.status === "ready" && (
                        <div className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                            <div className="px-3.5 py-2.5 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="px-2 py-0.5 rounded-md bg-white border border-gray-200 font-semibold text-gray-700">
                                        Total: {parsedPreview.totalItems}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 font-semibold text-emerald-700">
                                        Unmatched (To Add): {selectedImportCount}
                                    </span>
                                    {skipExisting && (
                                        <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 font-semibold text-amber-700 flex items-center gap-1">
                                            <SkipForward className="w-3 h-3" />
                                            Skipped (Already in Menu): {parsedPreview.totalSkipped}
                                        </span>
                                    )}
                                </div>
                                {parsedPreview.totalSkipped > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setShowSkipped((prev) => !prev)}
                                        className="text-[11px] font-semibold text-gray-600 hover:text-gray-900 underline"
                                    >
                                        {showSkipped ? "Hide skipped items" : `Show ${parsedPreview.totalSkipped} skipped items`}
                                    </button>
                                )}
                            </div>

                            <div className="max-h-[300px] overflow-y-auto divide-y divide-gray-100">
                                {parsedPreview.categories.map((cat) => {
                                    if (cat.unmatchedCount === 0 && !showSkipped) return null;
                                    const isCollapsed = collapsedCats.has(cat.name);

                                    return (
                                        <div key={cat.name} className="p-3">
                                            <button
                                                type="button"
                                                onClick={() => toggleCategoryCollapse(cat.name)}
                                                className="w-full flex items-center justify-between text-left"
                                            >
                                                <div className="flex items-center gap-2">
                                                    {isCollapsed ? (
                                                        <ChevronRight className="w-4 h-4 text-gray-400" />
                                                    ) : (
                                                        <ChevronDown className="w-4 h-4 text-gray-400" />
                                                    )}
                                                    <FolderTree className="w-4 h-4 text-primary" />
                                                    <span className="text-xs font-bold text-gray-800">{cat.name}</span>
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${cat.catExists ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700"}`}>
                                                        {cat.catExists ? "Existing Category" : "New Category"}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2 text-[11px]">
                                                    <span className="text-emerald-700 font-semibold">{cat.unmatchedCount} new</span>
                                                    {cat.skippedCount > 0 && (
                                                        <span className="text-gray-400">{cat.skippedCount} skipped</span>
                                                    )}
                                                </div>
                                            </button>

                                            {!isCollapsed && (
                                                <div className="mt-2 pl-6 space-y-2.5">
                                                    {cat.sub_category.map((sub) => {
                                                        if (sub.unmatchedCount === 0 && !showSkipped) return null;
                                                        return (
                                                            <div key={sub.name} className="border-l-2 border-gray-200 pl-3 space-y-1">
                                                                <div className="flex items-center gap-2">
                                                                    <Layers className="w-3.5 h-3.5 text-gray-400" />
                                                                    <span className="text-[11px] font-semibold text-gray-700">{sub.name}</span>
                                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded ${sub.subExists ? "bg-blue-50 text-blue-600" : "bg-emerald-50 text-emerald-600"}`}>
                                                                        {sub.subExists ? "Existing Subcategory" : "New Subcategory"}
                                                                    </span>
                                                                </div>

                                                                <div className="space-y-1 pt-0.5">
                                                                    {sub.items.map((entry) => {
                                                                        if (entry.willSkip && !showSkipped) return null;
                                                                        const isChecked = entry.willSkip
                                                                            ? forceIncludeKeys.has(entry.uid)
                                                                            : !deselectedKeys.has(entry.uid);
                                                                        const price = entry.raw.base_price ?? entry.raw.price ?? 0;
                                                                        const vegFlag = String(entry.raw.is_veg || "VEG").toUpperCase();

                                                                        return (
                                                                            <div
                                                                                key={entry.uid}
                                                                                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${
                                                                                    entry.willSkip && !isChecked
                                                                                        ? "bg-gray-50 text-gray-400"
                                                                                        : "bg-emerald-50/40 border border-emerald-100 text-gray-800"
                                                                                }`}
                                                                            >
                                                                                <div className="flex items-center gap-2 min-w-0">
                                                                                    <input
                                                                                        type="checkbox"
                                                                                        checked={isChecked}
                                                                                        onChange={() => toggleItemSelect(entry)}
                                                                                        title={entry.willSkip ? "Check to include anyway" : "Uncheck to skip"}
                                                                                        className="w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                                                                                    />
                                                                                    <span
                                                                                        className={`w-2 h-2 rounded-full shrink-0 ${
                                                                                            vegFlag === "NON_VEG" || vegFlag === "NON-VEG"
                                                                                                ? "bg-red-500"
                                                                                                : vegFlag === "EGG"
                                                                                                    ? "bg-amber-500"
                                                                                                    : "bg-emerald-500"
                                                                                        }`}
                                                                                    />
                                                                                    <span className={`truncate font-medium ${entry.willSkip && !isChecked ? "line-through" : ""}`}>
                                                                                        {entry.raw.name}
                                                                                    </span>
                                                                                    {Array.isArray(entry.raw.variants) && entry.raw.variants.length > 0 && (
                                                                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-500 shrink-0">
                                                                                            Variants
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                                <div className="flex items-center gap-2 shrink-0 ml-2">
                                                                                    {entry.willSkip && (
                                                                                        <span
                                                                                            className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100/70 text-amber-800 font-medium max-w-[220px] truncate"
                                                                                            title={entry.matchedExistingName ? `Matched "${entry.matchedExistingName}" (${entry.matchPercent}%)` : "Duplicate in JSON"}
                                                                                        >
                                                                                            {entry.exactExistsInMenu
                                                                                                ? "Exact match"
                                                                                                : entry.existsInMenu
                                                                                                    ? `~${entry.matchPercent}%: ${entry.matchedExistingName}`
                                                                                                    : "Duplicate in JSON"}
                                                                                        </span>
                                                                                    )}
                                                                                    <span className="font-semibold">₹{price}</span>
                                                                                </div>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {jsonImportResult !== null && (
                        <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-xs text-green-700 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                                Added <strong>{jsonImportResult.items}</strong> items across{" "}
                                <strong>{jsonImportResult.categories}</strong> categories
                                {jsonImportResult.skipped > 0 ? (
                                    <> (skipped <strong>{jsonImportResult.skipped}</strong> existing items)</>
                                ) : null}
                                .
                            </span>
                        </div>
                    )}

                    <div className="flex justify-end">
                        <button
                            onClick={handleImportJson}
                            disabled={parsedPreview.status !== "ready" || selectedImportCount === 0}
                            className="bg-emerald-600 text-white px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm"
                        >
                            <Code2 className="w-4 h-4" />
                            {skipExisting
                                ? `Add ${selectedImportCount} Unmatched Item${selectedImportCount === 1 ? "" : "s"} to Menu`
                                : `Import ${selectedImportCount} Item${selectedImportCount === 1 ? "" : "s"} to Menu`}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
