import { useState, useEffect, useMemo } from "react";
import { X, Plus, Trash2, Calculator, Loader2, CheckCircle2, CheckSquare, Square, ChevronDown, ChevronRight, AlertTriangle, Copy, Clipboard, Clock } from "lucide-react";
import api from "@/lib/api/axios";
import { useMenu } from "@/store/hooks/useMenu";
import useNotification from "@/store/hooks/useNotification";
import { useProgressiveRender } from "@/hooks/useProgressiveRender";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";

export default function PriceEditor({ allItems, updateItem }) {
    const { activeResId, activePlatform, menuData, getMenuByResId, queuePriceUpdates } = useMenu();
    const notification = useNotification();

    const [bulkUpdateOpen, setBulkUpdateOpen] = useState(false);
    const [bulkMode, setBulkMode] = useState("percentage"); // flat or percentage
    const [bulkAction, setBulkAction] = useState("increase"); // increase or decrease
    const [bulkValue, setBulkValue] = useState("");
    const [roundMode, setRoundMode] = useState("nearest9");
    const [targetSelection, setTargetSelection] = useState("all");
    const [selectedItems, setSelectedItems] = useState([]);
    const [expandedCategories, setExpandedCategories] = useState(new Set());
    const [isSubmittingBulk, setIsSubmittingBulk] = useState(false);
    const [previewAllItems, setPreviewAllItems] = useState([]);
    const [isPreviewMode, setIsPreviewMode] = useState(false);
    const [copiedVariants, setCopiedVariants] = useState(null);
    const [showUnderReviewOnly, setShowUnderReviewOnly] = useState(false);

    const isItemUnderReview = (item) => {
        if (!item) return false;
        const hasVariantReview = Array.isArray(item.variants) && item.variants.some(
            (vg) => Array.isArray(vg.options) && vg.options.some((opt) => opt.priceUnderReview)
        );
        return Boolean(
            item.priceUnderReview ||
            hasVariantReview ||
            item.onHold ||
            (Array.isArray(item.holdComments) && item.holdComments.length > 0) ||
            item.underReview ||
            item.isUnderReview ||
            item.reviewStatus === "under_review" ||
            item.reviewStatus === "pending" ||
            item.status === "under_review" ||
            item.status === "pending_approval"
        );
    };

    const underReviewItems = useMemo(() => (allItems || []).filter(isItemUnderReview), [allItems]);
    const displayedItems = useMemo(
        () => (showUnderReviewOnly ? underReviewItems : (allItems || [])),
        [showUnderReviewOnly, underReviewItems, allItems]
    );
    const {
        visibleItems: visiblePriceItems,
        hasMore: hasMorePriceItems,
        remaining: remainingPriceItems,
        showMore: showMorePriceItems,
        sentinelRef: priceSentinelRef,
    } = useProgressiveRender(displayedItems, 48);

    const toggleExpand = (catId) => {
        const newExpanded = new Set(expandedCategories);
        if (newExpanded.has(catId)) newExpanded.delete(catId);
        else newExpanded.add(catId);
        setExpandedCategories(newExpanded);
    };

    const toggleCategory = (cat, isChecked) => {
        const newSelected = new Set(selectedItems);
        cat.sub_category?.forEach(sub => {
            sub.items?.forEach(item => {
                if (isChecked) newSelected.add(item.id);
                else newSelected.delete(item.id);
            });
        });
        setSelectedItems(Array.from(newSelected));
    };

    const toggleSubCategory = (sub, isChecked) => {
        const newSelected = new Set(selectedItems);
        sub.items?.forEach(item => {
            if (isChecked) newSelected.add(item.id);
            else newSelected.delete(item.id);
        });
        setSelectedItems(Array.from(newSelected));
    };

    const toggleItem = (itemId, isChecked) => {
        const newSelected = new Set(selectedItems);
        if (isChecked) newSelected.add(itemId);
        else newSelected.delete(itemId);
        setSelectedItems(Array.from(newSelected));
    };

    const getCategoryState = (cat) => {
        let totalItems = 0;
        let selectedCount = 0;
        const selectedSet = new Set(selectedItems);
        cat.sub_category?.forEach(sub => {
            sub.items?.forEach(item => {
                totalItems++;
                if (selectedSet.has(item.id)) selectedCount++;
            });
        });
        if (totalItems === 0) return false;
        if (selectedCount === 0) return false;
        if (selectedCount === totalItems) return true;
        return "partial";
    };

    const getSubCategoryState = (sub) => {
        let totalItems = 0;
        let selectedCount = 0;
        const selectedSet = new Set(selectedItems);
        sub.items?.forEach(item => {
            totalItems++;
            if (selectedSet.has(item.id)) selectedCount++;
        });
        if (totalItems === 0) return false;
        if (selectedCount === 0) return false;
        if (selectedCount === totalItems) return true;
        return "partial";
    };

    const submitBulkUpdate = async (preview = true) => {
        if (!bulkValue || isNaN(Number(bulkValue)) || Number(bulkValue) <= 0) {
            notification.error("Please enter a valid positive number for the value.", { duration: 5000 });
            return;
        }

        setIsSubmittingBulk(true);
        try {
            const numVal = Number(bulkValue);
            let finalValue = bulkAction === "decrease" ? `-${numVal}` : `${numVal}`;
            if (bulkMode === "percentage") {
                finalValue += "%";
            }

            if (targetSelection === "items" && selectedItems.length === 0) {
                notification.error("Please select at least one item.", { duration: 5000 });
                setIsSubmittingBulk(false);
                return;
            }

            const { data } = await api.post(`/api/menu/${activeResId}/bulk-editor/price`, {
                value: finalValue,
                roundMode,
                targetSelection,
                selectedItems,
                preview,
                platform: activePlatform
            });

            if (!data.success) {
                throw new Error(data.message || "Failed to bulk update prices");
            }

            if (preview) {
                let flattenedPreview = [];
                const catArray = Array.isArray(data.previewMenu) ? data.previewMenu : data.previewMenu?.categories || [];
                catArray.forEach((cat, cIdx) => {
                    cat.sub_category?.forEach((sub, sIdx) => {
                        sub.items?.forEach((item, iIdx) => {
                            flattenedPreview.push({
                                ...item,
                                _uniqueKey: item._uniqueKey || `${cat.id || cIdx}-${sub.id || sIdx}-${item.id || iIdx}-${cIdx}-${sIdx}-${iIdx}`
                            });
                        });
                    });
                });
                setPreviewAllItems(flattenedPreview);
                setIsPreviewMode(true);
                setBulkUpdateOpen(false); // Close the sheet to show preview in main view
            } else {
                notification.success(`Successfully updated ${data.updated_items || 0} items/variants!`, { duration: 5000 });
                setBulkUpdateOpen(false);
                setBulkValue("");
                setIsPreviewMode(false);
                setPreviewAllItems([]);
                // Refresh data from server to show updated prices
                getMenuByResId({ resId: activeResId, platform: activePlatform });
            }
        } catch (error) {
            console.error("Bulk update error:", error);
            notification.error(error.message || "Something went wrong", { duration: 5000 });
        } finally {
            setIsSubmittingBulk(false);
        }
    };

    useEffect(() => {
        if (!isPreviewMode) return;

        const globalSaveBtn = document.getElementById("global-save-btn");
        if (!globalSaveBtn) return;

        const interceptSave = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            submitBulkUpdate(false);
        };

        // Use capture phase to intercept before the normal onClick fires
        globalSaveBtn.addEventListener("click", interceptSave, { capture: true });

        // Also add a visual hint to the global button
        const originalClasses = globalSaveBtn.className;

        globalSaveBtn.className = originalClasses.replace("bg-primary", "bg-green-600 hover:bg-green-700");

        return () => {
            globalSaveBtn.removeEventListener("click", interceptSave, { capture: true });
            globalSaveBtn.className = originalClasses;
        };
    }, [isPreviewMode, previewAllItems, roundMode, targetSelection, bulkMode, bulkAction, bulkValue, selectedItems]);

    const handleKeyDown = (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            const inputs = Array.from(document.querySelectorAll('.price-input-field'));
            const index = inputs.indexOf(e.target);
            if (index > -1 && index < inputs.length - 1) {
                inputs[index + 1].focus();
                inputs[index + 1].select();
            }
        }
    };

    const handleVariantPricePaste = (e, item, gIdx, oIdx) => {
        const pastedText = e.clipboardData.getData("Text");
        const prices = pastedText.split(/[\s,\t]+/).map(p => Number(p)).filter(p => !isNaN(p));

        if (prices.length > 1) {
            e.preventDefault();
            const newVariants = [...item.variants];
            newVariants[gIdx] = { ...newVariants[gIdx], options: [...newVariants[gIdx].options] };

            for (let i = 0; i < prices.length && oIdx + i < newVariants[gIdx].options.length; i++) {
                newVariants[gIdx].options[oIdx + i] = {
                    ...newVariants[gIdx].options[oIdx + i],
                    price: prices[i]
                };
            }

            updateItem({ itemId: item.id, updates: { variants: newVariants } });
        }
    };

    const addVariantGroup = (itemId, itemVariants) => {
        if (itemVariants && itemVariants.length >= 1) {
            notification.error("Only a single variant property is allowed.", { duration: 5000 });
            return;
        }

        const newGroup = {
            property_name: "Portion",
            property_id: `temp-${crypto.randomUUID()}`,
            options: [
                { option_name: "Half", price: 0, is_default: true, option_id: `temp-${crypto.randomUUID()}` },
                { option_name: "Full", price: 0, is_default: false, option_id: `temp-${crypto.randomUUID()}` }
            ]
        };
        updateItem({ itemId, updates: { variants: [...(itemVariants || []), newGroup] } });
    };

    const copyVariants = (itemVariants) => {
        if (!itemVariants || itemVariants.length === 0) return;
        setCopiedVariants(itemVariants);
        notification.success("Variants copied! You can paste them on other items.", { duration: 3000 });
    };

    const pasteVariants = (itemId, currentVariants) => {
        if (!copiedVariants) return;
        if (currentVariants && currentVariants.length >= 1) {
            notification.error("Remove existing variants before pasting.", { duration: 5000 });
            return;
        }

        const clonedVariants = copiedVariants.map(group => ({
            ...group,
            property_id: `temp-${crypto.randomUUID()}`,
            options: group.options.map(opt => ({
                ...opt,
                option_id: `temp-${crypto.randomUUID()}`
            }))
        }));

        updateItem({ itemId, updates: { variants: [...(currentVariants || []), ...clonedVariants] } });
        notification.success("Variants pasted successfully!", { duration: 3000 });
    };

    const addVariantOption = (itemId, itemVariants, gIdx) => {
        const newVariants = [...itemVariants];
        const newOptions = [...(newVariants[gIdx].options || []), { option_name: "New Option", price: 0, is_default: false, option_id: `temp-${crypto.randomUUID()}` }];
        newVariants[gIdx] = { ...newVariants[gIdx], options: newOptions };
        updateItem({ itemId, updates: { variants: newVariants } });
    };

    const updateVariantGroupName = (itemId, itemVariants, gIdx, newName) => {
        const newVariants = [...itemVariants];
        newVariants[gIdx] = { ...newVariants[gIdx], property_name: newName };
        updateItem({ itemId, updates: { variants: newVariants } });
    };

    const updateVariantOptionName = (itemId, itemVariants, gIdx, oIdx, newName) => {
        const newVariants = [...itemVariants];
        newVariants[gIdx] = { ...newVariants[gIdx], options: [...newVariants[gIdx].options] };
        newVariants[gIdx].options[oIdx] = { ...newVariants[gIdx].options[oIdx], option_name: newName };
        updateItem({ itemId, updates: { variants: newVariants } });
    };

    const deleteVariantGroup = (itemId, itemVariants, gIdx) => {
        const newVariants = itemVariants.filter((_, idx) => idx !== gIdx);
        updateItem({ itemId, updates: { variants: newVariants } });
    };

    const deleteVariantOption = (itemId, itemVariants, gIdx, oIdx) => {
        const newVariants = [...itemVariants];
        const newOptions = (newVariants[gIdx].options || []).filter((_, idx) => idx !== oIdx);
        newVariants[gIdx] = { ...newVariants[gIdx], options: newOptions };
        updateItem({ itemId, updates: { variants: newVariants } });
    };

    if (!allItems || allItems.length === 0) {
        return (
            <div className="flex-1 flex items-center justify-center text-gray-400">
                No items available.
            </div>
        );
    }

    return (
        <div className="flex h-full bg-gray-50/30 w-full overflow-hidden">
            <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-4 w-full">
                <div className="space-y-4">
                    <div className="flex justify-between items-end border-b pb-2">
                        <h2 className="text-lg font-bold text-gray-800">{isPreviewMode ? "Preview Price Changes" : "Price Editor"}</h2>
                        <div className="flex items-center gap-2">
                            {isPreviewMode ? (
                                <div className="flex items-center gap-3">
                                    <div className="flex items-center gap-2 mr-4">
                                        <AlertTriangle className="w-5 h-5 text-amber-500" />
                                        <div>
                                            <h3 className="text-sm font-bold text-gray-800">Preview Mode Active</h3>
                                            <p className="text-xs text-gray-500">Review your price changes below. Click <span className="font-semibold text-gray-700">Save Changes</span> in the top right when you are ready.</p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => {
                                            setIsPreviewMode(false);
                                        }}
                                        className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-4 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors bg-white shadow-sm"
                                    >
                                        Cancel Preview
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <button
                                        onClick={() => setBulkUpdateOpen(true)}
                                        className="flex items-center gap-2 text-sm bg-white/10 text-primary border border-primary px-3 py-1.5 rounded-lg hover:bg-primary/20 font-semibold shadow-sm transition-colors"
                                    >
                                        <Calculator size={16} /> Bulk Update Prices
                                    </button>
                                    {(activePlatform === "swiggy" || activePlatform === "ownly") && (
                                        <button
                                            onClick={() => {
                                                queuePriceUpdates();
                                                notification.success(`${activePlatform === "ownly" ? "Ownly" : "Swiggy"} price updates queued successfully!`, { duration: 3000 });
                                            }}
                                            className="flex items-center gap-2 text-sm bg-blue-50 text-blue-600 border border-blue-200 px-3 py-1.5 rounded-lg hover:bg-blue-100 font-semibold shadow-sm transition-colors"
                                        >
                                            <CheckSquare size={16} /> Queue Prices
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    {underReviewItems.length > 0 && (
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-xs">
                            <div className="flex items-center gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 border border-amber-200">
                                    <Clock className="h-4 w-4" />
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-amber-900">
                                        {underReviewItems.length} {underReviewItems.length === 1 ? "item is" : "items are"} currently Under Review
                                    </p>
                                    <p className="text-[11px] text-amber-800/90">
                                        These prices or items are pending platform moderation/review and are highlighted below.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowUnderReviewOnly((prev) => !prev)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${showUnderReviewOnly
                                    ? "bg-amber-600 text-white border-amber-700 hover:bg-amber-700"
                                    : "bg-white text-amber-900 border-amber-300 hover:bg-amber-100"
                                    }`}
                            >
                                {showUnderReviewOnly ? "Show All Items" : `Filter Under Review (${underReviewItems.length})`}
                            </button>
                        </div>
                    )}

                    <div className="bg-white border rounded-xl shadow-sm overflow-hidden">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-50 border-b text-gray-500 font-semibold">
                                <tr>
                                    <th className="p-3 w-1/3">Item Name</th>
                                    <th className="p-3">Base Price (₹)</th>
                                    <th className="p-3 w-1/2">Variants Prices (₹)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y">
                                {visiblePriceItems.map((item, index) => {
                                    const underReview = isItemUnderReview(item);
                                    const isPriceUnderReview = Boolean(
                                        item.priceUnderReview ||
                                        (Array.isArray(item.variants) && item.variants.some(
                                            (vg) => Array.isArray(vg.options) && vg.options.some((opt) => opt.priceUnderReview)
                                        ))
                                    );
                                    const reviewNotes = Array.from(new Set([
                                        ...(Array.isArray(item.holdComments) ? item.holdComments : []),
                                        ...(Array.isArray(item.priceReviewComments) ? item.priceReviewComments : []),
                                    ].filter(Boolean)));
                                    return (
                                        <tr
                                            key={item._uniqueKey || `${item.id}-${index}`}
                                            className={underReview ? "bg-amber-50/40 hover:bg-amber-50/70 border-l-4 border-l-amber-500" : "hover:bg-gray-50/50"}
                                        >
                                            <td className="p-3 font-medium text-gray-900 align-top">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span>{item.name || "Unnamed Item"}</span>
                                                    {underReview && (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-300 shrink-0">
                                                            <Clock className="h-3 w-3 text-amber-600" />
                                                            Under Review
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="text-[10px] text-gray-400 font-normal mt-0.5">
                                                    {item._parentCategoryName} &gt; {item._parentSubCategoryName}
                                                </div>
                                                {underReview && reviewNotes.length > 0 && (
                                                    <div className="mt-1.5 rounded-md bg-amber-100/70 border border-amber-200 px-2 py-1 text-[11px] text-amber-900 font-medium leading-snug">
                                                        {reviewNotes.join(" • ")}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="p-3 align-top">
                                                {(() => {
                                                    const previewItem = isPreviewMode ? previewAllItems.find(i => (i._uniqueKey && item._uniqueKey ? i._uniqueKey === item._uniqueKey : i.id === item.id)) : null;
                                                    const hasChanged = previewItem && previewItem.base_price !== item.base_price;

                                                    if (isPreviewMode && previewItem) {
                                                        return hasChanged ? (
                                                            <div className="flex flex-col gap-1">
                                                                <span className="text-gray-400 line-through text-[12px] font-medium w-24 px-2 py-0.5">₹{item.base_price ?? "0"}</span>
                                                                <span className="text-green-700 font-bold text-sm bg-green-50 px-2 py-1 rounded-md w-24 border border-green-200 shadow-sm flex items-center justify-center">
                                                                    ₹{previewItem.base_price}
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span className="text-gray-700 font-semibold text-sm w-24 px-2 py-1 inline-block opacity-60">₹{item.base_price ?? "0"}</span>
                                                        );
                                                    }

                                                    return (
                                                        <div className="flex flex-col gap-1">
                                                            <input
                                                                type="number"
                                                                value={item.base_price ?? ""}
                                                                onChange={(e) => updateItem({ itemId: item.id, updates: { base_price: e.target.value === "" ? "" : Number(e.target.value) } })}
                                                                onKeyDown={handleKeyDown}
                                                                className={`price-input-field w-24 border rounded-md px-2 py-1 outline-none focus:border-primary text-sm font-semibold shadow-sm ${isPriceUnderReview ? "border-amber-300 bg-amber-50/40 text-amber-950" : "bg-white"
                                                                    }`}
                                                                placeholder="0"
                                                            />
                                                            {isPriceUnderReview && (
                                                                <div className="flex flex-col gap-0.5">
                                                                    <span className="text-[10px] font-semibold text-amber-700 flex items-center gap-1">
                                                                        <AlertTriangle className="h-2.5 w-2.5 shrink-0" /> Price under review
                                                                    </span>
                                                                    {item.approved_price !== undefined && item.approved_price !== item.base_price && (
                                                                        <span className="text-[10px] text-gray-500">
                                                                            Live: ₹{item.approved_price}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td className="p-3 align-top space-y-3">
                                                {(!item.variants || item.variants.length === 0) ? (
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-gray-400 text-xs italic">No variants</span>
                                                        {!isPreviewMode && (
                                                            <>
                                                                <button
                                                                    onClick={() => addVariantGroup(item.id, item.variants)}
                                                                    className="text-[10px] font-bold text-primary bg-primary/10 px-2 py-1 rounded hover:bg-primary/20 flex items-center gap-1 transition-colors"
                                                                >
                                                                    <Plus size={10} strokeWidth={3} /> Add Variant
                                                                </button>
                                                                {copiedVariants && (
                                                                    <button
                                                                        onClick={() => pasteVariants(item.id, item.variants)}
                                                                        className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded hover:bg-emerald-100 flex items-center gap-1 transition-colors"
                                                                        title="Paste Variants"
                                                                    >
                                                                        <Clipboard size={10} strokeWidth={3} /> Paste
                                                                    </button>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="space-y-3">
                                                        {!isPreviewMode && (
                                                            <div className="flex justify-end -mb-2">
                                                                <button
                                                                    onClick={() => copyVariants(item.variants)}
                                                                    className="text-[10px] font-bold text-gray-500 hover:text-blue-600 flex items-center gap-1 transition-colors"
                                                                >
                                                                    <Copy size={10} strokeWidth={3} /> Copy Variants
                                                                </button>
                                                            </div>
                                                        )}
                                                        {item.variants.map((group, gIdx) => (
                                                            <div key={gIdx} className="space-y-1.5 p-2 bg-gray-50/50 border border-gray-100 rounded-md shadow-sm">
                                                                <div className="flex items-center justify-between gap-2">
                                                                    <div className="flex items-center gap-2">
                                                                        <input
                                                                            type="text"
                                                                            value={group.property_name}
                                                                            onChange={(e) => updateVariantGroupName(item.id, item.variants, gIdx, e.target.value)}
                                                                            disabled={isPreviewMode}
                                                                            className={`text-xs font-semibold text-gray-700 bg-transparent outline-none ${isPreviewMode ? 'opacity-80' : 'focus:border-b focus:border-primary'} px-1 w-24`}
                                                                        />
                                                                        {!isPreviewMode && (
                                                                            <button
                                                                                onClick={() => addVariantOption(item.id, item.variants, gIdx)}
                                                                                className="text-[10px] font-bold text-primary hover:bg-primary/10 px-1.5 py-0.5 rounded transition-colors flex items-center gap-1"
                                                                            >
                                                                                <Plus size={10} strokeWidth={3} /> Option
                                                                            </button>
                                                                        )}
                                                                    </div>

                                                                    {!isPreviewMode && (
                                                                        <button
                                                                            onClick={() => deleteVariantGroup(item.id, item.variants, gIdx)}
                                                                            className="text-gray-400 hover:text-red-500 p-1 rounded transition-colors"
                                                                            title="Delete Group"
                                                                        >
                                                                            <Trash2 size={12} />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                <div className="flex flex-wrap gap-2">
                                                                    {(group.options || []).map((opt, oIdx) => (
                                                                        <div
                                                                            key={oIdx}
                                                                            className={`flex items-center text-xs rounded border overflow-hidden shadow-sm focus-within:border-primary ${opt.priceUnderReview
                                                                                ? "border-amber-300 bg-amber-50/40 ring-1 ring-amber-200"
                                                                                : "bg-white border-gray-200"
                                                                                }`}
                                                                        >
                                                                            {opt.priceUnderReview && (
                                                                                <span
                                                                                    className="px-1.5 py-1.5 bg-amber-100 text-amber-800 border-r border-amber-200 text-[9px] font-bold flex items-center gap-0.5 shrink-0"
                                                                                    title={opt.approved_price !== undefined ? `Under review (Live: ₹${opt.approved_price})` : "Price under review"}
                                                                                >
                                                                                    <Clock className="h-2.5 w-2.5 text-amber-600" />
                                                                                    Review
                                                                                </span>
                                                                            )}
                                                                            <input
                                                                                type="text"
                                                                                value={opt.option_name || ""}
                                                                                onChange={(e) => updateVariantOptionName(item.id, item.variants, gIdx, oIdx, e.target.value)}
                                                                                disabled={isPreviewMode}
                                                                                className={`px-2 py-1.5 bg-gray-50 border-r border-gray-200 text-gray-700 font-medium outline-none w-16 ${isPreviewMode ? 'opacity-80' : ''}`}
                                                                                placeholder="Opt"
                                                                            />
                                                                            {(() => {
                                                                                const previewItem = isPreviewMode ? previewAllItems.find(i => i.id === item.id) : null;
                                                                                const previewOpt = previewItem?.variants?.[gIdx]?.options?.[oIdx];
                                                                                const hasChanged = previewOpt && previewOpt.price !== opt.price;

                                                                                if (isPreviewMode && previewItem) {
                                                                                    return hasChanged ? (
                                                                                        <div className="flex flex-col gap-0.5 px-1 py-1 w-16 bg-green-50 justify-center">
                                                                                            <span className="text-[10px] text-gray-400 line-through text-center leading-none">₹{opt.price ?? "0"}</span>
                                                                                            <span className="text-green-700 font-bold text-xs text-center leading-none">₹{previewOpt.price}</span>
                                                                                        </div>
                                                                                    ) : (
                                                                                        <div className="flex flex-col gap-0.5 px-1 py-1.5 w-16 justify-center opacity-60">
                                                                                            <span className="text-gray-700 font-semibold text-xs text-center">₹{opt.price ?? "0"}</span>
                                                                                        </div>
                                                                                    );
                                                                                }

                                                                                return (
                                                                                    <input
                                                                                        type="number"
                                                                                        value={opt.price ?? ""}
                                                                                        onChange={(e) => {
                                                                                            const newVariants = [...item.variants];
                                                                                            newVariants[gIdx] = { ...newVariants[gIdx], options: [...newVariants[gIdx].options] };
                                                                                            newVariants[gIdx].options[oIdx] = { ...newVariants[gIdx].options[oIdx], price: e.target.value === "" ? "" : Number(e.target.value) };
                                                                                            updateItem({ itemId: item.id, updates: { variants: newVariants } });
                                                                                        }}
                                                                                        onKeyDown={handleKeyDown}
                                                                                        onPaste={(e) => handleVariantPricePaste(e, item, gIdx, oIdx)}
                                                                                        className="price-input-field w-16 px-1 py-1.5 outline-none bg-white font-semibold text-center focus:bg-primary/5"
                                                                                        placeholder="0"
                                                                                    />
                                                                                );
                                                                            })()}
                                                                            {!isPreviewMode && (
                                                                                <button
                                                                                    onClick={() => deleteVariantOption(item.id, item.variants, gIdx, oIdx)}
                                                                                    className="bg-gray-50 px-1.5 py-1.5 border-l border-gray-200 text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors flex items-center justify-center"
                                                                                    title="Remove Option"
                                                                                >
                                                                                    <X size={12} strokeWidth={2.5} />
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        ))}
                                                        {(!item.variants || item.variants.length < 1) && !isPreviewMode && (
                                                            <button
                                                                onClick={() => addVariantGroup(item.id, item.variants)}
                                                                className="text-[10px] font-bold text-primary hover:bg-primary/10 px-2 py-1 rounded transition-colors flex items-center gap-1 mt-1"
                                                            >
                                                                <Plus size={10} strokeWidth={3} /> Add Variant Group
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {hasMorePriceItems && (
                        <div ref={priceSentinelRef} className="flex justify-center py-4">
                            <button
                                type="button"
                                onClick={showMorePriceItems}
                                className="px-4 py-1.5 rounded-full border border-gray-200 bg-white text-xs font-medium text-gray-600 hover:bg-gray-50 shadow-2xs cursor-pointer"
                            >
                                Load more ({remainingPriceItems} remaining)
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <Sheet open={bulkUpdateOpen} onOpenChange={setBulkUpdateOpen}>
                <SheetContent className="max-w-md w-full sm:max-w-md p-0 flex flex-col h-full bg-slate-50 border-l-0 sm:border-l shadow-2xl">
                    <SheetHeader className="px-6 py-5 bg-white border-b border-gray-100 shrink-0">
                        <SheetTitle className="text-xl">Bulk Price Update</SheetTitle>
                        <SheetDescription className="text-gray-500">
                            Apply a flat or percentage increase/decrease to all items and variants in this menu.
                        </SheetDescription>
                    </SheetHeader>

                    <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
                        <div className="space-y-2">
                            <label className="text-xs font-semibold text-gray-600">Apply To</label>
                            <div className="flex border rounded-md overflow-hidden">
                                <button
                                    onClick={() => setTargetSelection("all")}
                                    className={`flex-1 py-1.5 px-2 text-xs font-medium ${targetSelection === "all" ? "bg-primary text-white" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                >
                                    Entire Menu
                                </button>
                                <button
                                    onClick={() => setTargetSelection("items")}
                                    className={`flex-1 py-1.5 px-2 text-xs font-medium border-l ${targetSelection === "items" ? "bg-primary text-white border-primary" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                >
                                    Selected Items
                                </button>
                            </div>
                        </div>

                        {targetSelection === "items" && menuData && (
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-gray-600">Select Items</label>
                                <div className="max-h-60 overflow-y-auto border border-gray-200 rounded-md p-2 bg-white shadow-sm space-y-1">
                                    {menuData.map(cat => {
                                        const catState = getCategoryState(cat);
                                        const isExpanded = expandedCategories.has(cat.id);
                                        return (
                                            <div key={cat.id} className="select-none">
                                                <div className="flex items-center gap-2 py-1.5 hover:bg-slate-50 rounded-lg px-2 group transition-colors">
                                                    <div
                                                        className="w-5 h-5 flex items-center justify-center cursor-pointer text-gray-400 hover:text-gray-800"
                                                        onClick={() => toggleExpand(cat.id)}
                                                    >
                                                        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                                                    </div>
                                                    <div
                                                        className="cursor-pointer text-gray-400 hover:text-primary transition-colors flex items-center justify-center"
                                                        onClick={() => toggleCategory(cat, catState !== true)}
                                                    >
                                                        {catState === true ? <CheckSquare className="w-4 h-4 text-primary" /> :
                                                            catState === "partial" ? <div className="w-4 h-4 border-[2px] border-primary bg-primary/20 rounded-[3px]" /> :
                                                                <Square className="w-4 h-4" />}
                                                    </div>
                                                    <span className="font-semibold text-[13px] text-gray-800 cursor-pointer truncate" onClick={() => toggleExpand(cat.id)}>
                                                        {cat.name || "Unnamed Category"}
                                                    </span>
                                                </div>

                                                {isExpanded && (
                                                    <div className="ml-7 border-l-2 border-gray-100 pl-2 space-y-1 mt-1 mb-2">
                                                        {cat.sub_category?.map(sub => {
                                                            const subState = getSubCategoryState(sub);
                                                            return (
                                                                <div key={sub.id}>
                                                                    <div className="flex items-center gap-2 py-1 hover:bg-slate-50 rounded-md px-2 transition-colors">
                                                                        <div
                                                                            className="cursor-pointer text-gray-400 hover:text-primary transition-colors flex items-center justify-center"
                                                                            onClick={() => toggleSubCategory(sub, subState !== true)}
                                                                        >
                                                                            {subState === true ? <CheckSquare className="w-4 h-4 text-primary" /> :
                                                                                subState === "partial" ? <div className="w-4 h-4 border-[2px] border-primary bg-primary/20 rounded-[3px]" /> :
                                                                                    <Square className="w-4 h-4" />}
                                                                        </div>
                                                                        <span className="font-medium text-[12px] text-gray-700 truncate">{sub.name || "Unnamed Subcategory"}</span>
                                                                    </div>

                                                                    <div className="ml-6 space-y-0.5 mt-1">
                                                                        {sub.items?.map((item, index) => {
                                                                            const isItemChecked = selectedItems.includes(item.id);
                                                                            return (
                                                                                <div key={item._uniqueKey || `${sub.id}-${item.id}-${index}`} className="flex items-center gap-2 py-1 hover:bg-slate-50 rounded px-2 transition-colors">
                                                                                    <div
                                                                                        className="cursor-pointer text-gray-300 hover:text-primary transition-colors flex items-center justify-center"
                                                                                        onClick={() => toggleItem(item.id, !isItemChecked)}
                                                                                    >
                                                                                        {isItemChecked ? <CheckSquare className="w-3.5 h-3.5 text-primary" /> : <Square className="w-3.5 h-3.5" />}
                                                                                    </div>
                                                                                    <span className="text-[12px] text-gray-600 truncate">{item.name || "Unnamed Item"}</span>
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

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-gray-600">Action</label>
                                <div className="flex border rounded-md overflow-hidden">
                                    <button
                                        onClick={() => setBulkAction("increase")}
                                        className={`flex-1 py-1.5 text-sm font-medium ${bulkAction === "increase" ? "bg-primary text-white" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                    >
                                        +
                                    </button>
                                    <button
                                        onClick={() => setBulkAction("decrease")}
                                        className={`flex-1 py-1.5 text-sm font-medium border-l ${bulkAction === "decrease" ? "bg-primary text-white border-primary" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                    >
                                        -
                                    </button>
                                </div>
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-semibold text-gray-600">Type</label>
                                <div className="flex border rounded-md overflow-hidden">
                                    <button
                                        onClick={() => setBulkMode("percentage")}
                                        className={`flex-1 py-1.5 px-2 text-sm font-medium ${bulkMode === "percentage" ? "bg-primary text-white" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                    >
                                        %
                                    </button>
                                    <button
                                        onClick={() => setBulkMode("flat")}
                                        className={`flex-1 py-1.5 text-sm font-medium border-l ${bulkMode === "flat" ? "bg-primary text-white border-primary" : "bg-gray-50 text-gray-600 hover:bg-gray-100"}`}
                                    >
                                        Flat
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-xs font-semibold text-gray-600">Value</label>
                            <div className="relative">
                                <input
                                    type="number"
                                    value={bulkValue}
                                    onChange={(e) => setBulkValue(e.target.value)}
                                    placeholder={bulkMode === "percentage" ? "e.g. 10" : "e.g. 50"}
                                    className="w-full border rounded-md px-3 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
                                />
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-semibold">
                                    {bulkMode === "percentage" ? "%" : "₹"}
                                </span>
                            </div>
                        </div>

                        <div className="mt-4">
                            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Rounding Option</label>
                            <select
                                value={roundMode}
                                onChange={(e) => setRoundMode(e.target.value)}
                                className="w-full border rounded-md px-3 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 text-sm font-medium text-gray-700 bg-white"
                            >
                                <option value="none">No Rounding</option>
                                <option value="nearest9">Simply Round to 9 (e.g. ₹300 → ₹299)</option>
                                <option value="next9">Round to Next 9 Only (e.g. ₹301 → ₹309)</option>
                            </select>
                        </div>
                    </div>

                    <SheetFooter className="p-6 bg-white border-t border-gray-100 shrink-0 flex-col gap-3 sm:flex-col sm:space-x-0">
                        <Button
                            type="button"
                            onClick={() => submitBulkUpdate(true)}
                            disabled={isSubmittingBulk || !bulkValue}
                            className="w-full gap-2 h-11 text-[15px] font-semibold rounded-xl"
                        >
                            {isSubmittingBulk ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
                            Preview Changes
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setBulkUpdateOpen(false)}
                            className="w-full h-11 text-[15px] font-semibold rounded-xl border-gray-200 text-gray-700 hover:bg-gray-50"
                        >
                            Cancel
                        </Button>
                    </SheetFooter>
                </SheetContent>
            </Sheet>
        </div>
    );
}
