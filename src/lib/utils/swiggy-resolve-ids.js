import Menu from "@/model/menu";
import { SwiggyClient } from "@/lib/api/swiggy-client";

const isTempId = (val) => !val || String(val).startsWith("temp-");
const normName = (val) => String(val || "").trim().toLowerCase();

/**
 * Resolves real Swiggy numeric categoryId and subCategoryId whenever temp-... IDs are present.
 * Checks: 1) current MenuSync document, 2) stored Menu document, 3) live Swiggy menu API.
 */
export async function resolveSwiggyCategoryIds({
    resId,
    req,
    sync,
    categoryId,
    categoryName,
    subCategoryId,
    subCategoryName,
}) {
    let resolvedCategoryId = categoryId;
    let resolvedSubCategoryId = subCategoryId;

    const needCat = isTempId(resolvedCategoryId);
    const needSub = subCategoryId !== undefined && isTempId(resolvedSubCategoryId);

    if (!needCat && !needSub) {
        return { categoryId: resolvedCategoryId, subCategoryId: resolvedSubCategoryId };
    }

    const targetCatName = normName(categoryName);
    const targetSubName = normName(subCategoryName);

    // 1. Check sync.updated_menu (in case categories/sub_categories were updated in MongoDB)
    if (sync?.updated_menu) {
        const syncCats = Array.isArray(sync.updated_menu.categories) ? sync.updated_menu.categories : [];
        const syncSubs = Array.isArray(sync.updated_menu.sub_categories) ? sync.updated_menu.sub_categories : [];

        if (isTempId(resolvedCategoryId) && targetCatName) {
            const matchedCat = syncCats.find(
                (c) => !isTempId(c?.id) && normName(c?.name) === targetCatName
            );
            if (matchedCat?.id) resolvedCategoryId = matchedCat.id;
        }

        if (subCategoryId !== undefined && isTempId(resolvedSubCategoryId) && targetSubName) {
            const matchedSub = syncSubs.find(
                (s) =>
                    !isTempId(s?.id) &&
                    normName(s?.name) === targetSubName &&
                    (!resolvedCategoryId || isTempId(resolvedCategoryId) || String(s.categoryId) === String(resolvedCategoryId))
            ) || syncSubs.find((s) => !isTempId(s?.id) && normName(s?.name) === targetSubName);
            if (matchedSub?.id) {
                resolvedSubCategoryId = matchedSub.id;
                if (isTempId(resolvedCategoryId) && !isTempId(matchedSub.categoryId)) {
                    resolvedCategoryId = matchedSub.categoryId;
                }
            }
        }
    }

    // 2. Check stored Menu document in MongoDB
    if (isTempId(resolvedCategoryId) || (subCategoryId !== undefined && isTempId(resolvedSubCategoryId))) {
        const menuDoc = await Menu.findOne({ resId, platform: "swiggy" }).lean();
        const menuCats = Array.isArray(menuDoc?.menu) ? menuDoc.menu : [];

        for (const cat of menuCats) {
            const catMatches =
                (!isTempId(resolvedCategoryId) && String(cat.id) === String(resolvedCategoryId)) ||
                (targetCatName && normName(cat.name) === targetCatName);

            if (isTempId(resolvedCategoryId) && catMatches && !isTempId(cat.id)) {
                resolvedCategoryId = cat.id;
            }

            if (subCategoryId !== undefined && isTempId(resolvedSubCategoryId) && targetSubName) {
                if (catMatches || !targetCatName) {
                    const matchedSub = (cat.sub_category || []).find(
                        (s) => !isTempId(s?.id) && normName(s?.name) === targetSubName
                    );
                    if (matchedSub?.id) {
                        resolvedSubCategoryId = matchedSub.id;
                        if (isTempId(resolvedCategoryId) && !isTempId(cat.id)) {
                            resolvedCategoryId = cat.id;
                        }
                    }
                }
            }
        }
    }

    // 3. Fallback: fetch live Swiggy menu (handles Retry Failed / stale Menu doc)
    if (
        (isTempId(resolvedCategoryId) && targetCatName) ||
        (subCategoryId !== undefined && isTempId(resolvedSubCategoryId) && targetSubName)
    ) {
        try {
            const menuResp = await SwiggyClient({
                req,
                endpoint: `/api/cms/menu-revision/v1/restaurant-menu-wrapper/${resId}`,
                method: "GET",
                params: { disabled: true, item_slots: true, tickets: true },
            });
            const categoriesOrder = menuResp?.data?.data?.menu?.categories_order || [];

            for (const cat of categoriesOrder) {
                const catMatches =
                    (!isTempId(resolvedCategoryId) && String(cat.id) === String(resolvedCategoryId)) ||
                    (targetCatName && normName(cat.name) === targetCatName);

                if (isTempId(resolvedCategoryId) && catMatches && !isTempId(cat.id)) {
                    resolvedCategoryId = cat.id;
                }

                if (subCategoryId !== undefined && isTempId(resolvedSubCategoryId) && targetSubName) {
                    if (catMatches || !targetCatName) {
                        const matchedSub = (cat.sub_categories_order || []).find(
                            (s) => !isTempId(s?.id) && normName(s?.name) === targetSubName
                        );
                        if (matchedSub?.id) {
                            resolvedSubCategoryId = matchedSub.id;
                            if (isTempId(resolvedCategoryId) && !isTempId(cat.id)) {
                                resolvedCategoryId = cat.id;
                            }
                        }
                    }
                }
            }
        } catch (err) {
            console.warn("Live Swiggy menu fallback ID lookup failed:", err?.message);
        }
    }

    return {
        categoryId: resolvedCategoryId,
        subCategoryId: resolvedSubCategoryId,
    };
}
