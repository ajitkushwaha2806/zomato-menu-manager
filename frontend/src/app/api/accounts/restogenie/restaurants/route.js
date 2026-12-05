import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Restaurant from "@/model/restaurant";
import { restogenieClient } from "@/lib/api/restogenie-client";

function extractStoreList(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== "object") return [];

    const directCandidates = [
        payload.data,
        payload.stores,
        payload.storeList,
        payload.restaurants,
        payload.result,
        payload.list,
        payload.content,
        payload.rows,
        payload.data?.stores,
        payload.data?.storeList,
        payload.data?.list,
        payload.data?.content,
        payload.data?.rows,
    ];

    for (const candidate of directCandidates) {
        if (Array.isArray(candidate)) return candidate;
    }

    for (const val of Object.values(payload)) {
        if (Array.isArray(val)) return val;
    }

    return [];
}

export async function GET(req) {
    try {
        let liveStores = [];
        let rawResponse = null;
        let apiError = null;

        try {
            const res = await restogenieClient({
                req,
                endpoint: "/erp/eh4u/graph/getStoreListByUserPermission",
                method: "GET",
            });
            rawResponse = res.data;
            liveStores = extractStoreList(res.data);
        } catch (err) {
            console.error(
                "Error calling RestoGenie /erp/eh4u/graph/getStoreListByUserPermission:",
                err?.response?.data || err.message
            );
            apiError = err;
        }

        const entities = [];
        const seen = new Set();

        for (const store of liveStores) {
            if (!store || typeof store !== "object") continue;
            const rawIdCandidates = [
                store.webSiteAppId,
                store.websiteAppId,
                store.storeRefId,
                store.ere4uStoreId,
                store.thirdPartyStoreId,
                store.tpStoreId,
                store.refId,
                store.storeId,
                store.id,
                store.restaurantId,
                store.branchId,
                store.outletId,
                store.code,
            ];
            const storeId = String(
                rawIdCandidates.find((val) => val !== null && val !== undefined && String(val).trim() !== "") ?? ""
            ).trim();
            if (!storeId || seen.has(storeId)) continue;
            seen.add(storeId);

            const name =
                store.storeName ||
                store.name ||
                store.restaurantName ||
                store.outletName ||
                store.branchName ||
                store.title ||
                `Store ${storeId}`;

            const subzone =
                [
                    store.locality || store.area || store.areaName || store.address,
                    store.city || store.cityName || store.zone || store.state,
                ]
                    .filter((part) => typeof part === "string" && part.trim().length > 0)
                    .join(", ") ||
                store.subzone ||
                store.storeCode ||
                store.code ||
                "RestoGenie";

            entities.push({
                id: storeId,
                name,
                subzone,
                thumbnail: store.logo || store.image || store.imageUrl || store.thumbnail || null,
                platform: "restogenie",
                raw: store,
            });
        }

        try {
            await dbConnect();
            if (entities.length > 0) {
                await Promise.allSettled(
                    entities.map((e) =>
                        Restaurant.findOneAndUpdate(
                            { resId: e.id },
                            {
                                resId: e.id,
                                name: e.name,
                                platform: "restogenie",
                            },
                            { upsert: true, new: true }
                        )
                    )
                );
            }
        } catch (dbErr) {
            console.warn("DB operation error in RestoGenie restaurants route:", dbErr.message);
        }

        if (!entities.length && apiError) {
            return NextResponse.json(
                {
                    success: false,
                    message:
                        apiError?.response?.data?.message ||
                        apiError.message ||
                        "Failed to fetch RestoGenie restaurants",
                },
                { status: apiError?.response?.status || apiError?.status || 500 }
            );
        }

        return NextResponse.json({
            success: true,
            entities,
            data: rawResponse,
        });
    } catch (err) {
        console.error("General error in RestoGenie restaurants route:", err);
        return NextResponse.json(
            {
                success: false,
                message: err.message || "Internal server error",
            },
            { status: 500 }
        );
    }
}
