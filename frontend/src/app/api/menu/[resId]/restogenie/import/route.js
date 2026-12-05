import Menu from "@/model/menu";
import Restaurant from "@/model/restaurant";
import dbConnect from "@/lib/dbConnect";
import { NextResponse } from "next/server";
import axios from "axios";
import { restogenieClient } from "@/lib/api/restogenie-client";

export const dynamic = "force-dynamic";

function buildRestogenieImageUrl(imgUrl, imgName) {
    const base = typeof imgUrl === "string" ? imgUrl.trim() : "";
    const name = typeof imgName === "string" ? imgName.trim() : "";
    if (!base && !name) return "";
    if (!base) return name;
    if (!name) return base;
    if (base.endsWith(name) || base.endsWith(encodeURIComponent(name))) {
        return base;
    }
    return `${base.replace(/\/$/, "")}/${encodeURIComponent(name)}`;
}

function normalizeFoodType(item) {
    const wera = String(item?.weraVegOrNonVeg || "").toLowerCase();
    if (wera === "egg") return "EGG";
    if (wera.includes("non")) return "NON_VEG";
    if (wera === "veg") return "VEG";

    const ft = String(item?.foodType ?? "").toLowerCase();
    if (ft === "3" || ft === "egg") return "EGG";
    if (ft === "2" || ft.includes("non")) return "NON_VEG";
    return "VEG";
}

function extractItemsList(rawData) {
    if (Array.isArray(rawData)) return rawData;
    if (!rawData || typeof rawData !== "object") return [];

    const directCandidates = [
        rawData.items,
        rawData.data,
        rawData.itemList,
        rawData.result,
        rawData.list,
        rawData.content,
        rawData.data?.items,
        rawData.data?.itemList,
    ];
    for (const candidate of directCandidates) {
        if (Array.isArray(candidate)) return candidate;
    }
    return [];
}

export function parseRestogenieMenu(rawResponse, resId, fallbackRestaurantName = "") {
    let totalItems = 0;
    let totalImages = 0;

    const parseItem = (item) => {
        totalItems++;

        const is_veg = normalizeFoodType(item);

        // Parse optionGroup / variants if present
        const itemVariants = [];
        const rawGroups = Array.isArray(item?.optionGroup)
            ? item.optionGroup
            : Array.isArray(item?.variants)
            ? item.variants
            : [];

        for (let gIdx = 0; gIdx < rawGroups.length; gIdx++) {
            const grp = rawGroups[gIdx];
            if (!grp || typeof grp !== "object") continue;
            const rawOpts = Array.isArray(grp.options)
                ? grp.options
                : Array.isArray(grp.optionList)
                ? grp.optionList
                : Array.isArray(grp.items)
                ? grp.items
                : [];
            if (rawOpts.length === 0) continue;

            const options = rawOpts
                .map((opt, oIdx) => ({
                    option_name: opt.name || opt.optionName || opt.option_name || `Option ${oIdx + 1}`,
                    option_id: String(opt.id ?? opt.optionId ?? opt.option_id ?? `${gIdx}-${oIdx}`),
                    variant_id: String(opt.id ?? opt.variant_id ?? opt.optionId ?? `${gIdx}-${oIdx}`),
                    price: Number(opt.price ?? opt.amount ?? 0),
                    markupPrice: Number(opt.markupPrice ?? opt.price ?? opt.amount ?? 0),
                    inStock: opt.available !== false && opt.status !== false && opt.inStock !== false,
                    is_default: oIdx === 0,
                }))
                .sort((a, b) => a.price - b.price);

            if (options.length > 0) {
                options.forEach((opt, idx) => {
                    opt.is_default = idx === 0;
                });
                itemVariants.push({
                    property_name: grp.name || grp.groupName || grp.property_name || "Variations",
                    property_id: String(grp.id ?? grp.groupId ?? grp.property_id ?? `vg-${gIdx}`),
                    options,
                });
            }
        }

        // Price calculation
        let basePrice = Number(item?.price ?? item?.floorPrice?.floor01Price ?? 0);
        let minPrice = basePrice;
        let maxPrice = basePrice;

        if (itemVariants.length > 0) {
            const allVariantPrices = itemVariants
                .flatMap((v) => v.options.map((o) => o.price))
                .filter((p) => typeof p === "number" && !isNaN(p) && p >= 0);

            if (allVariantPrices.length > 0) {
                minPrice = Math.min(...allVariantPrices);
                maxPrice = Math.max(...allVariantPrices);
                basePrice = minPrice;
            }
        }

        // Media extraction from itemImages or img_url/img_name
        const media = [];
        const rawImages = Array.isArray(item?.itemImages) ? item.itemImages : [];
        for (const img of rawImages) {
            const url = buildRestogenieImageUrl(img?.img_url || img?.url, img?.img_name);
            if (url) {
                media.push({
                    ...(img?.id ? { mediaId: img.id } : {}),
                    url,
                    thumbUrl: url,
                });
            }
        }
        if (media.length === 0) {
            const fallbackUrl = buildRestogenieImageUrl(item?.img_url, item?.img_name);
            if (fallbackUrl) {
                media.push({
                    url: fallbackUrl,
                    thumbUrl: fallbackUrl,
                });
            }
        }
        if (media.length > 0) {
            totalImages++;
        }

        const primaryImage = media[0]?.url || "";
        const inStock = item?.available !== false && item?.status !== false;
        const description =
            (typeof item?.description === "string" && item.description.trim()) ||
            (typeof item?.fullDescription === "string" && item.fullDescription.trim()) ||
            (typeof item?.shortDescription === "string" && item.shortDescription.trim()) ||
            "";

        return {
            id: String(item.id),
            temp_id: "",
            name: item.name?.trim() || "",
            description,
            base_price: basePrice,
            price: basePrice,
            min_price: minPrice,
            max_price: maxPrice,
            is_veg,
            imageUrl: primaryImage,
            image_url: primaryImage,
            packing_charges: Number(item?.packingCharge ?? 0),
            media,
            variants: itemVariants,
            addons: [],
            status: inStock,
            inStock,
            raw: item,
        };
    };

    const categoriesInput = Array.isArray(rawResponse?.categories)
        ? rawResponse.categories
        : Array.isArray(rawResponse?.data?.categories)
        ? rawResponse.data.categories
        : null;

    let parsedMenu = [];

    if (categoriesInput && categoriesInput.length > 0) {
        parsedMenu = categoriesInput.map((cat, catIdx) => {
            const catId = String(cat.id ?? `cat-${catIdx}`);
            const catName = cat.name?.trim() || `Category ${catIdx + 1}`;
            const subCategories = [];

            const rawSubcats = Array.isArray(cat.category) ? cat.category : [];
            if (rawSubcats.length > 0) {
                rawSubcats.forEach((sub, sIdx) => {
                    const subId = String(sub.id ?? `sub-${catId}-${sIdx}`);
                    const subName = sub.name?.trim() || catName;
                    subCategories.push({
                        id: subId,
                        categoryId: catId,
                        temp_id: "",
                        name: subName,
                        sortOrder: sub.sort_order ?? sub.sortOrder ?? sIdx,
                        items: (Array.isArray(sub.items) ? sub.items : []).map(parseItem),
                    });
                });
            }

            if (Array.isArray(cat.items) && cat.items.length > 0) {
                subCategories.push({
                    id: `sub-${catId}`,
                    categoryId: catId,
                    temp_id: "",
                    name: catName,
                    sortOrder: 0,
                    items: cat.items.map(parseItem),
                });
            }

            if (subCategories.length === 0) {
                subCategories.push({
                    id: `sub-${catId}`,
                    categoryId: catId,
                    temp_id: "",
                    name: catName,
                    sortOrder: 0,
                    items: [],
                });
            }

            return {
                id: catId,
                temp_id: "",
                name: catName,
                sortOrder: cat.sort_order ?? cat.sortOrder ?? catIdx,
                sub_category: subCategories,
            };
        });
    } else {
        const itemsList = extractItemsList(rawResponse);
        const categoryMap = new Map();

        for (const item of itemsList) {
            if (!item || typeof item !== "object" || !item.id) continue;
            const parsed = parseItem(item);
            const firstCat = Array.isArray(item.categories) && item.categories.length > 0 ? item.categories[0] : null;
            const catId = String(firstCat?.id ?? item.categoryId ?? "uncategorized");
            const catName = firstCat?.name?.trim() || item.categoryName?.trim() || "Menu Items";
            const catSort = firstCat?.sort_order ?? firstCat?.sortOrder ?? categoryMap.size;

            if (!categoryMap.has(catId)) {
                categoryMap.set(catId, {
                    id: catId,
                    temp_id: "",
                    name: catName,
                    sortOrder: catSort,
                    items: [],
                });
            }
            categoryMap.get(catId).items.push(parsed);
        }

        parsedMenu = Array.from(categoryMap.values())
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
            .map((cat) => ({
                id: cat.id,
                temp_id: "",
                name: cat.name,
                sortOrder: cat.sortOrder,
                sub_category: [
                    {
                        id: `sub-${cat.id}`,
                        categoryId: cat.id,
                        temp_id: "",
                        name: cat.name,
                        sortOrder: 0,
                        items: cat.items,
                    },
                ],
            }));
    }

    const restaurantName =
        rawResponse?.restaurant?.name ||
        rawResponse?.storeName ||
        fallbackRestaurantName ||
        `RestoGenie Store #${resId}`;

    return {
        restaurantName,
        parsedMenu,
        totalItems,
        totalImages,
    };
}

async function handleImport(req, resId) {
    if (!resId) {
        return NextResponse.json(
            { success: false, message: "Restaurant ID is required." },
            { status: 400 }
        );
    }

    try {
        await dbConnect();

        const existingRestaurant = await Restaurant.findOne({ resId: String(resId), platform: "restogenie" }).lean();

        const fetchItemDetail = async (targetStoreId) => {
            const url = `https://www.ere4u.in/thirdparty/ere4u-staging/item/getItemDetail/${encodeURIComponent(
                String(targetStoreId)
            )}?isItemUnique=false&isAllItems=true`;

            return axios.get(url, {
                headers: {
                    Accept: "application/json, text/plain, */*",
                    "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
                    Connection: "keep-alive",
                    "Content-Type": "application/json",
                    Origin: "https://live.restogenie.in",
                    Referer: "https://live.restogenie.in/",
                    "User-Agent":
                        "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Mobile Safari/537.36",
                },
                timeout: 30000,
                validateStatus: () => true,
            });
        };

        let rgResponse = await fetchItemDetail(resId);
        let rawData = rgResponse.data;

        const errText = typeof rawData === "string" ? rawData : (rawData?.message || rawData?.error || "");
        if ((rgResponse.status >= 400 || !rawData) && String(errText).toLowerCase().includes("storerefid")) {
            try {
                const storesResp = await restogenieClient({
                    req,
                    endpoint: "/erp/eh4u/graph/getStoreListByUserPermission",
                    method: "GET",
                });
                const payload = storesResp.data;
                const list = Array.isArray(payload)
                    ? payload
                    : payload?.data || payload?.stores || payload?.storeList || payload?.result || payload?.list || [];
                const matchedStore = Array.isArray(list)
                    ? list.find((s) =>
                        [s?.id, s?.storeId, s?.restaurantId, s?.branchId, s?.outletId]
                            .map((v) => String(v ?? ""))
                            .includes(String(resId))
                    )
                    : null;
                if (matchedStore) {
                    const refCandidate = [
                        matchedStore.webSiteAppId,
                        matchedStore.websiteAppId,
                        matchedStore.storeRefId,
                        matchedStore.ere4uStoreId,
                        matchedStore.thirdPartyStoreId,
                        matchedStore.tpStoreId,
                        matchedStore.refId,
                        matchedStore.posStoreId,
                    ].find((v) => v !== null && v !== undefined && String(v).trim() !== "" && String(v) !== String(resId));
                    if (refCandidate) {
                        rgResponse = await fetchItemDetail(refCandidate);
                        rawData = rgResponse.data;
                    }
                }
            } catch (resolveErr) {
                console.warn("Could not resolve storeRefId from RestoGenie store list:", resolveErr?.message);
            }
        }

        if (rgResponse.status >= 400 || !rawData) {
            throw new Error(
                (typeof rawData === "string" ? rawData : rawData?.message || rawData?.error) ||
                    `Failed to fetch RestoGenie menu (HTTP ${rgResponse.status}).`
            );
        }

        const { restaurantName, parsedMenu, totalItems, totalImages } = parseRestogenieMenu(
            rawData,
            resId,
            existingRestaurant?.name || ""
        );

        // Preserve working display URLs (sourceUrl or /uploads/restogenie/*) for items whose ere4u staging URL is non-public (404)
        const existingMenuDoc = await Menu.findOne({ resId: String(resId), platform: "restogenie" }).lean();
        if (existingMenuDoc && Array.isArray(existingMenuDoc.menu)) {
            const existingItemMap = new Map();
            for (const cat of existingMenuDoc.menu) {
                for (const sub of cat.sub_category || []) {
                    for (const it of sub.items || []) {
                        if (it?.id) existingItemMap.set(String(it.id), it);
                    }
                }
            }

            for (const cat of parsedMenu) {
                for (const sub of cat.sub_category || []) {
                    for (const it of sub.items || []) {
                        const prev = existingItemMap.get(String(it.id));
                        if (!prev || !Array.isArray(prev.media) || prev.media.length === 0) continue;
                        if (!Array.isArray(it.media) || it.media.length === 0) continue;

                        it.media = it.media.map((m, idx) => {
                            const matchedPrev =
                                prev.media.find((pm) => m.mediaId && pm?.mediaId && String(pm.mediaId) === String(m.mediaId)) ||
                                prev.media[idx] ||
                                prev.media[0];
                            const workingUrl =
                                matchedPrev?.sourceUrl ||
                                (matchedPrev?.url && !matchedPrev.url.includes("eRe4u-third-party-staging/uploads")
                                    ? matchedPrev.url
                                    : "");
                            if (workingUrl) {
                                return {
                                    ...m,
                                    url: workingUrl,
                                    thumbUrl: workingUrl,
                                    sourceUrl: workingUrl,
                                };
                            }
                            return m;
                        });
                        const primaryUrl = it.media[0]?.url || it.imageUrl;
                        if (primaryUrl) {
                            it.imageUrl = primaryUrl;
                            it.image_url = primaryUrl;
                        }
                    }
                }
            }
        }

        const updatedMenuDoc = await Menu.findOneAndUpdate(
            { resId: String(resId), platform: "restogenie" },
            {
                resId: String(resId),
                platform: "restogenie",
                name: restaurantName,
                menu: parsedMenu,
                addons: [],
            },
            { upsert: true, new: true }
        );

        try {
            await Restaurant.findOneAndUpdate(
                { resId: String(resId) },
                {
                    name: restaurantName,
                    platform: "restogenie",
                },
                { upsert: true }
            );
        } catch (rErr) {
            console.warn("Could not upsert RestoGenie Restaurant record:", rErr.message);
        }

        return NextResponse.json({
            success: true,
            message: "Menu imported successfully from RestoGenie",
            data: updatedMenuDoc,
            total_items: totalItems,
            stats: {
                items: totalItems,
                totalImagesFound: totalImages,
                categories: parsedMenu.length,
            },
        });
    } catch (err) {
        console.error("RestoGenie Menu Import Error:", err?.response?.data || err.message);
        return NextResponse.json(
            {
                success: false,
                message: err?.response?.data?.message || err.message || "Failed to import RestoGenie menu.",
            },
            { status: err?.response?.status || 500 }
        );
    }
}

export async function GET(req, { params }) {
    const { resId } = await params;
    return handleImport(req, resId);
}

export async function POST(req, { params }) {
    const { resId } = await params;
    return handleImport(req, resId);
}
