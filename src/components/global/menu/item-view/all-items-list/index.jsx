"use client";
import { useMemo } from "react";
import MenuItemRow from "../menu-item-card";
import { useMenu } from "@/store/hooks/useMenu";
import { useProgressiveRender } from "@/hooks/useProgressiveRender";

export default function AllItemsList({ menuData, updateItem, deleteItem, moveItem }) {
    const { addItem } = useMenu();
    const allItems = useMemo(() => {
        const items = [];
        if (Array.isArray(menuData)) {
            menuData.forEach((cat) => {
                if (cat.sub_category) {
                    cat.sub_category.forEach((sub, sIdx) => {
                        if (sub.items) {
                            sub.items.forEach((item, iIdx) => {
                                items.push({
                                    ...item,
                                    _uniqueKey: `${cat.id || ''}-${sub.id || sIdx}-${item.id || iIdx}`,
                                    _parentCategoryId: cat.id,
                                    _parentSubCategoryId: sub.id,
                                });
                            });
                        }
                    });
                }
            });
        }
        return items;
    }, [menuData]);

    const {
        visibleItems,
        hasMore,
        remaining,
        showMore,
        sentinelRef,
    } = useProgressiveRender(allItems, 40);

    const handleConvertVariantsToItems = (itemToConvert, groupIndex) => {
        if (!itemToConvert._parentSubCategoryId) return;
        
        const group = itemToConvert.variants[groupIndex];
        if (!group || !group.options || group.options.length === 0) return;

        group.options.forEach(option => {
            if (!option.option_name) return;
            addItem({
                subCategoryId: itemToConvert._parentSubCategoryId,
                item: {
                    ...itemToConvert,
                    id: `temp-${crypto.randomUUID()}`,
                    name: `${option.option_name} ${itemToConvert.name || ''}`.trim(),
                    base_price: option.price || 0,
                    variants: [],
                }
            });
        });

        // Delete original item
        deleteItem(itemToConvert.id);
    };

    return (
        <div className="flex h-full flex-1 flex-col border-x bg-background/95">
            <div className="flex items-center justify-between border-b bg-background px-6 py-4">
                <div>
                    <h2 className="text-xl font-semibold">All Items</h2>
                    <p className="text-sm text-muted-foreground">
                        {allItems.length} total items
                    </p>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
                {allItems.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-muted-foreground">
                        No items found across any categories.
                    </div>
                ) : (
                    <div className="space-y-4">
                        {visibleItems
                            .map((item, index) => (
                                    <MenuItemRow
                                        key={item._uniqueKey || `${item.id}-${index}`}
                                        item={item}
                                        categories={menuData}
                                        isAllItemsView={true}
                                        onChange={(updatedItem) => {
                                            if (updatedItem._parentSubCategoryId && updatedItem._parentSubCategoryId !== item._parentSubCategoryId) {
                                                moveItem(item.id, updatedItem._parentSubCategoryId);
                                            } else {
                                                updateItem(item.id, updatedItem);
                                            }
                                        }}
                                        onDelete={() => deleteItem(item.id)}
                                        onConvertVariantsToItems={handleConvertVariantsToItems}
                                    />
                            ))}
                        {hasMore && (
                            <div ref={sentinelRef} className="flex justify-center py-4">
                                <button
                                    type="button"
                                    onClick={showMore}
                                    className="px-4 py-1.5 rounded-full border bg-white text-xs font-medium text-muted-foreground hover:bg-muted/40 shadow-2xs cursor-pointer"
                                >
                                    Load more ({remaining} remaining)
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
