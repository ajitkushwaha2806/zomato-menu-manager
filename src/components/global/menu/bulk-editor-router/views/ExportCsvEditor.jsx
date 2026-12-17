import { useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { Download, Table, CheckCircle2, Layers, Eye } from "lucide-react";
import useNotification from "@/store/hooks/useNotification";

const BASE_HEADERS = [
    "Name",
    "Online_Name",
    "Description",
    "Short_Code",
    "Sap_Code",
    "HSN_Code",
    "Parent_Category",
    "Category",
    "Category_online_display",
    "Price",
    "Attributes",
    "Goods_Services",
    "Rank",
    "Packing_Charges",
    "Allow_Decimal_Qty",
];

const ADDON_GROUP_HEADERS = [
    "Addon_Group_Name",
    "Addon_Group_Selection",
    "Addon_Group_Min",
    "Addon_Group_Max",
];

const VARIATION_HEADERS = [
    "Variation",
    "Variation_Price",
    "Variation_Sap_Code",
    "Variation_Packing_Charges",
];

function escapeCsvCell(value) {
    if (value === null || value === undefined) return "";
    const str = String(value);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function normalizeAttribute(item) {
    const raw = item?.is_veg ?? item?.dietary ?? item?.food_type ?? item?.attributes;
    if (raw === true || raw === 1 || String(raw).toUpperCase() === "VEG" || String(raw) === "1") {
        return "veg";
    }
    if (String(raw).toUpperCase() === "EGG" || String(raw) === "3") {
        return "egg";
    }
    if (
        raw === false ||
        raw === 2 ||
        String(raw).toUpperCase() === "NON_VEG" ||
        String(raw).toUpperCase() === "NON-VEG" ||
        String(raw) === "2"
    ) {
        return "non-veg";
    }
    return String(raw || "veg").toLowerCase();
}

function extractVariants(item) {
    const list = [];
    if (!Array.isArray(item?.variants) || item.variants.length === 0) return list;

    for (const groupOrVariant of item.variants) {
        if (!groupOrVariant) continue;

        if (Array.isArray(groupOrVariant.options) && groupOrVariant.options.length > 0) {
            const groupName =
                groupOrVariant.group_name ||
                groupOrVariant.property_name ||
                groupOrVariant.name ||
                "Variation";

            for (const opt of groupOrVariant.options) {
                if (!opt) continue;
                const optName = opt.option_name || opt.name || opt.title || "";
                if (!optName) continue;
                list.push({
                    groupName,
                    name: optName,
                    price: opt.price ?? opt.base_price ?? 0,
                    sapCode: opt.sap_code || opt.sapCode || "",
                    packingCharges: opt.packing_charges ?? opt.packingCharges ?? null,
                });
            }
        } else if (
            groupOrVariant.price !== undefined ||
            groupOrVariant.base_price !== undefined ||
            groupOrVariant.option_name ||
            groupOrVariant.name
        ) {
            const optName = groupOrVariant.option_name || groupOrVariant.name || groupOrVariant.title || "";
            if (!optName) continue;
            list.push({
                groupName: groupOrVariant.group_name || groupOrVariant.property_name || "Variation",
                name: optName,
                price: groupOrVariant.price ?? groupOrVariant.base_price ?? 0,
                sapCode: groupOrVariant.sap_code || groupOrVariant.sapCode || "",
                packingCharges: groupOrVariant.packing_charges ?? groupOrVariant.packingCharges ?? null,
            });
        }
    }

    return list;
}

function extractAddonGroups(item, addonsById) {
    const rawAddons = item?.addons || item?.addon_groups || item?.addonGroups || [];
    if (!Array.isArray(rawAddons) || rawAddons.length === 0) return [];

    const resolved = [];
    for (const entry of rawAddons) {
        if (!entry) continue;
        const addonObj =
            typeof entry === "object"
                ? entry
                : addonsById.get(String(entry)) || null;

        if (!addonObj) continue;
        const name = addonObj.name || addonObj.addon_group_name || addonObj.title || "";
        if (!name) continue;

        const min = addonObj.min ?? addonObj.min_selection ?? addonObj.minSelection ?? 0;
        const max = addonObj.max ?? addonObj.max_selection ?? addonObj.maxSelection ?? 1;
        const selection =
            addonObj.selection ||
            addonObj.addon_group_selection ||
            (Number(max) === 1 ? "S" : "M");

        resolved.push({ name, selection, min, max });
    }
    return resolved;
}

function makeShortCodeBase(name) {
    const words = String(name || "")
        .replace(/[^a-zA-Z0-9\s]/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return "ITM";
    if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
    return words.map((w) => w[0]).join("").slice(0, 4).toUpperCase();
}

function buildCsvData(allItems = [], addonsData = []) {
    const addonsById = new Map();
    if (Array.isArray(addonsData)) {
        for (const a of addonsData) {
            if (a?.id !== undefined && a?.id !== null) {
                addonsById.set(String(a.id), a);
            }
        }
    }

    let variantCount = 0;
    let maxAddonGroups = 1;
    let maxVariations = 1;

    const preparedItems = allItems.map((item, idx) => {
        const variants = extractVariants(item);
        const addonGroups = extractAddonGroups(item, addonsById);
        variantCount += variants.length;
        if (addonGroups.length > maxAddonGroups) maxAddonGroups = addonGroups.length;
        if (variants.length > maxVariations) maxVariations = variants.length;
        return { item, idx, variants, addonGroups };
    });

    const headers = [...BASE_HEADERS];
    for (let aIdx = 0; aIdx < maxAddonGroups; aIdx++) {
        headers.push(...ADDON_GROUP_HEADERS);
    }
    headers.push("Variation_group_name");
    for (let vIdx = 0; vIdx < maxVariations; vIdx++) {
        headers.push(...VARIATION_HEADERS);
    }

    const usedNames = new Set();
    const usedShortCodes = new Set();

    const rows = preparedItems.map(({ item, idx, variants, addonGroups }) => {
        const rawName = String(item?.name || `Item ${idx + 1}`).trim();
        const parentCategory = item?._parentCategoryName || "";
        const category = item?._parentSubCategoryName || parentCategory;
        const categoryOnlineDisplay = category;
        const onlineName = String(item?.online_name || item?.onlineName || rawName).trim();

        // Ensure Name is unique across the sheet so the importer never rejects duplicate rows
        let uniqueName = rawName;
        if (usedNames.has(uniqueName.toLowerCase())) {
            const catHint = category || parentCategory;
            if (catHint && !usedNames.has(`${rawName} (${catHint})`.toLowerCase())) {
                uniqueName = `${rawName} (${catHint})`;
            } else {
                let n = 2;
                while (usedNames.has(`${rawName} (${n})`.toLowerCase())) {
                    n++;
                }
                uniqueName = `${rawName} (${n})`;
            }
        }
        usedNames.add(uniqueName.toLowerCase());

        // Ensure Short_Code is never blank and always unique
        let shortCode = String(item?.short_code || item?.shortCode || "").trim();
        if (!shortCode || usedShortCodes.has(shortCode.toLowerCase())) {
            const base = shortCode || makeShortCodeBase(uniqueName);
            let candidate = `${base}${idx + 1}`;
            let suffix = 1;
            while (usedShortCodes.has(candidate.toLowerCase())) {
                candidate = `${base}${idx + 1}_${suffix++}`;
            }
            shortCode = candidate;
        }
        usedShortCodes.add(shortCode.toLowerCase());

        const description = item?.description || "";
        const sapCode = item?.sap_code || item?.sapCode || "";
        const hsnCode = item?.hsn_code || item?.hsnCode || "";
        const attributes = normalizeAttribute(item);
        const goodsServices = item?.goods_services || item?.goodsServices || "goods";
        const rank = item?.rank ?? item?.order ?? idx + 1;
        const packingCharges = item?.packing_charges ?? item?.packingCharges ?? 0;
        const allowDecimalQty = item?.allow_decimal_qty || item?.allowDecimalQty ? "Yes" : "No";
        const hasVariants = variants.length > 0;
        const itemPrice = hasVariants ? 0 : (item?.base_price ?? item?.price ?? 0);

        const row = [
            uniqueName,
            onlineName,
            description,
            shortCode,
            sapCode,
            hsnCode,
            parentCategory,
            category,
            categoryOnlineDisplay,
            itemPrice,
            attributes,
            goodsServices,
            rank,
            packingCharges,
            allowDecimalQty,
        ];

        for (let aIdx = 0; aIdx < maxAddonGroups; aIdx++) {
            const a = addonGroups[aIdx];
            if (a) {
                row.push(a.name, a.selection, a.min, a.max);
            } else {
                row.push("", "", "", "");
            }
        }

        row.push(hasVariants ? (variants[0].groupName || "Variation") : "");

        for (let vIdx = 0; vIdx < maxVariations; vIdx++) {
            const v = variants[vIdx];
            if (v) {
                row.push(v.name, v.price, v.sapCode, v.packingCharges ?? packingCharges);
            } else {
                row.push("", "", "", "");
            }
        }

        return row;
    });

    return { headers, rows, variantCount };
}

export default function ExportCsvEditor({ allItems = [] }) {
    const notification = useNotification();
    const addonsData = useSelector((state) => state.menu.addonsData);
    const restaurantName = useSelector((state) => state.menu.restaurantName);
    const [showPreview, setShowPreview] = useState(true);

    const { headers, rows, variantCount } = useMemo(
        () => buildCsvData(allItems, addonsData),
        [allItems, addonsData]
    );

    const handleExport = () => {
        if (!allItems || allItems.length === 0) {
            notification.error("No items available to export.");
            return;
        }

        try {
            const csvLines = [
                headers.map(escapeCsvCell).join(","),
                ...rows.map((row) => row.map(escapeCsvCell).join(",")),
            ];

            // Plain UTF-8 without BOM so strict template header validators match "Name" cleanly
            const csvString = csvLines.join("\n");
            const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            const safeRest = (restaurantName || "menu")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_|_$/g, "");
            link.href = url;
            link.setAttribute("download", `${safeRest}_menu_${new Date().toISOString().split("T")[0]}.csv`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            notification.success(`Exported ${rows.length} CSV rows (${allItems.length} items, ${variantCount} variations)!`);
        } catch (error) {
            console.error("CSV Export failed:", error);
            notification.error("Failed to export menu as CSV.");
        }
    };

    const previewRows = rows.slice(0, 12);

    return (
        <div className="flex-1 flex overflow-hidden relative bg-neutral-50/40">
            <div className="flex-1 overflow-y-auto p-6 transition-all duration-300 ease-in-out w-full">
                <div className="mx-auto space-y-6">
                    <div className="border-b border-neutral-200/60 pb-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h2 className="text-xl font-bold tracking-tight text-neutral-900 flex items-center gap-2">
                                <Table className="w-6 h-6 text-primary" /> Export Menu as CSV
                            </h2>
                            <p className="text-sm text-muted-foreground mt-1">
                                Exports your menu in the Petpooja/standard CSV template with variations, addon groups, packing charges, and categories.
                            </p>
                        </div>
                        <button
                            onClick={handleExport}
                            disabled={!allItems || allItems.length === 0}
                            className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-primary-foreground py-2.5 px-5 rounded-lg font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-sm cursor-pointer"
                        >
                            <Download className="w-4 h-4" />
                            Download CSV ({rows.length} rows)
                        </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="bg-white border rounded-xl p-4 flex items-center gap-3 shadow-2xs">
                            <div className="p-2.5 bg-primary/10 rounded-lg text-primary">
                                <Table className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-xl font-bold text-neutral-900">{allItems.length}</div>
                                <div className="text-xs text-muted-foreground">Menu Items</div>
                            </div>
                        </div>
                        <div className="bg-white border rounded-xl p-4 flex items-center gap-3 shadow-2xs">
                            <div className="p-2.5 bg-emerald-500/10 rounded-lg text-emerald-600">
                                <Layers className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-xl font-bold text-neutral-900">{variantCount}</div>
                                <div className="text-xs text-muted-foreground">Total Variations</div>
                            </div>
                        </div>
                        <div className="bg-white border rounded-xl p-4 flex items-center gap-3 shadow-2xs">
                            <div className="p-2.5 bg-blue-500/10 rounded-lg text-blue-600">
                                <CheckCircle2 className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-xl font-bold text-neutral-900">{rows.length}</div>
                                <div className="text-xs text-muted-foreground">Template CSV Rows</div>
                            </div>
                        </div>
                    </div>

                    <div className="bg-white border rounded-xl shadow-sm overflow-hidden">
                        <div className="px-4 py-3 border-b bg-neutral-50/70 flex items-center justify-between">
                            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-800">
                                <Eye className="w-4 h-4 text-neutral-500" />
                                CSV Template Preview {rows.length > 12 ? `(first 12 of ${rows.length} rows)` : ""}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowPreview((p) => !p)}
                                className="text-xs text-primary hover:underline font-medium cursor-pointer"
                            >
                                {showPreview ? "Hide Preview" : "Show Preview"}
                            </button>
                        </div>

                        {showPreview && (
                            <div className="overflow-x-auto max-h-[420px]">
                                <table className="w-full text-left text-xs whitespace-nowrap">
                                    <thead className="bg-neutral-100/80 border-b text-neutral-600 sticky top-0">
                                        <tr>
                                            {headers.map((h, hIdx) => (
                                                <th key={`${h}-${hIdx}`} className="px-3 py-2 font-semibold border-r last:border-r-0">
                                                    {h}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y">
                                        {previewRows.length === 0 ? (
                                            <tr>
                                                <td colSpan={headers.length} className="p-6 text-center text-neutral-400">
                                                    No items available to preview.
                                                </td>
                                            </tr>
                                        ) : (
                                            previewRows.map((row, rIdx) => (
                                                <tr key={rIdx} className="hover:bg-neutral-50/60">
                                                    {row.map((cell, cIdx) => (
                                                        <td key={cIdx} className="px-3 py-2 border-r last:border-r-0 max-w-[220px] truncate text-neutral-700" title={String(cell ?? "")}>
                                                            {cell === "" || cell === null || cell === undefined ? (
                                                                <span className="text-neutral-300">—</span>
                                                            ) : (
                                                                String(cell)
                                                            )}
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
