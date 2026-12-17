import { NextResponse } from "next/server";
import { petpoojaClient } from "@/lib/api/petpooja-client";

export const dynamic = "force-dynamic";

/**
 * GET /api/menu/[resId]/petpooja/session
 * Hits /api/v1/session/me to check active restaurant & current platform selection (Swiggy, Zomato, or Base Menu).
 * Hits /api/v1/menu/trigger/integration-outlets?mode=grid to get all integration channels & outlets.
 */
export async function GET(req, { params }) {
    try {
        const { resId } = await params;

        // 1. Fetch active session info from Petpooja
        const sessionRes = await petpoojaClient({
            req,
            endpoint: "/api/v1/session/me",
            method: "GET",
        });

        let sessionData = sessionRes?.data || sessionRes || {};

        // Select restaurant whenever Petpooja has no restaurant selected or is on a different one
        let targetResId = resId && String(resId) !== "0" ? String(resId) : (sessionData?.restaurantId ? String(sessionData.restaurantId) : null);
        if (!targetResId) {
            try {
                const hierRes = await petpoojaClient({
                    req,
                    endpoint: "/api/v1/restaurants/hierarchy",
                    method: "GET",
                });
                const list = Array.isArray(hierRes?.data) ? hierRes.data : (Array.isArray(hierRes) ? hierRes : []);
                const firstWithId = list.find((r) => r?.id);
                if (firstWithId?.id) targetResId = String(firstWithId.id);
            } catch {}
        }

        if (targetResId && String(sessionData?.restaurantId || "") !== targetResId) {
            try {
                await petpoojaClient({
                    req,
                    endpoint: "/api/v1/restaurants/select",
                    method: "POST",
                    data: { restaurant_id: targetResId },
                });
                const refreshed = await petpoojaClient({
                    req,
                    endpoint: "/api/v1/session/me",
                    method: "GET",
                });
                sessionData = refreshed?.data || refreshed || sessionData;
            } catch (selErr) {
                console.warn("Could not switch restaurant in Petpooja session:", selErr?.message);
            }
        }

        const platformSelection = sessionData?.platformSelection || null;

        // 2. Fetch list of available integrated platforms & outlets (do not filter out any outlet type)
        let integrationOutlets = [];
        try {
            const intRes = await petpoojaClient({
                req,
                endpoint: "/api/v1/menu/trigger/integration-outlets?mode=grid",
                method: "GET",
            });
            integrationOutlets = intRes?.data || [];
        } catch (intErr) {
            console.warn("Could not fetch /api/v1/menu/trigger/integration-outlets:", intErr?.message);
        }

        const allOutlets = (Array.isArray(integrationOutlets) ? integrationOutlets : [])
            .slice()
            .sort((a, b) => {
                const aName = a.name?.toLowerCase() || "";
                const bName = b.name?.toLowerCase() || "";
                const rank = (n) => (n.includes("zomato") ? 0 : n.includes("swiggy") ? 1 : 2);
                return rank(aName) - rank(bName);
            });

        // 3. Determine active platform name by matching with integration outlets (preserve Base Menu when unselected)
        const currentClientId = Number(
            platformSelection?.client_id ??
            platformSelection?.clientId ??
            platformSelection?.userId
        );
        const currentMappedId = Number(
            platformSelection?.mapped_res_id ??
            platformSelection?.mappedResId ??
            platformSelection?.mappedId
        );

        const hasPlatformSelection = !isNaN(currentClientId) && currentClientId > 0 && !isNaN(currentMappedId) && currentMappedId > 0;

        let activeMenuPlatform = "Base Menu (In-House)";
        if (hasPlatformSelection) {
            const matchedChannel = allOutlets.find((ch) => Number(ch.userId) === currentClientId);
            if (matchedChannel) {
                const matchedOutlet = (matchedChannel.outlets || []).find((o) => Number(o.mappedId) === currentMappedId);
                if (matchedOutlet && matchedOutlet.restaurantName) {
                    activeMenuPlatform = `${matchedChannel.name} - ${matchedOutlet.restaurantName}`;
                } else {
                    activeMenuPlatform = matchedChannel.name;
                }
            } else {
                activeMenuPlatform = platformSelection?.restaurant_area_name || platformSelection?.name || "Online Platform";
            }
        }

        return NextResponse.json({
            success: true,
            data: {
                userId: sessionData.userId || null,
                restaurantId: sessionData.restaurantId || targetResId || String(resId),
                platformSelection: hasPlatformSelection ? {
                    clientId: currentClientId,
                    client_id: currentClientId,
                    mappedResId: currentMappedId,
                    mapped_res_id: currentMappedId,
                    name: activeMenuPlatform,
                } : null,
                activeMenuPlatform: activeMenuPlatform,
                isBaseMenu: !hasPlatformSelection,
                integrationOutlets: allOutlets,
                session: sessionData,
            },
        });
    } catch (error) {
        console.error("Petpooja Session Fetch Error:", error);
        return NextResponse.json(
            {
                success: false,
                message: error?.message || "Failed to fetch Petpooja session details",
            },
            { status: 500 }
        );
    }
}

/**
 * POST /api/menu/[resId]/petpooja/session
 * Switches the active menu platform on Petpooja (e.g. Swiggy, Zomato, or Base Menu)
 * by calling POST /api/v1/menu/platforms/select.
 * 
 * Payload: { client_id: number, mapped_res_id: number, reset?: boolean }
 */
export async function POST(req, { params }) {
    try {
        const { resId } = await params;
        const body = await req.json();
        const { client_id, mapped_res_id, reset } = body;

        let selectResult = null;

        if (reset || Number(client_id) === -1 || Number(client_id) === 0) {
            // Reset to base menu
            try {
                selectResult = await petpoojaClient({
                    req,
                    endpoint: "/api/v1/menu/platforms/select",
                    method: "POST",
                    data: { client_id: -1, mapped_res_id: -1 },
                });
            } catch (e) {
                selectResult = await petpoojaClient({
                    req,
                    endpoint: "/api/v1/menu/platforms/select",
                    method: "POST",
                    data: { client_id: 0, mapped_res_id: 0 },
                });
            }
        } else if (client_id && mapped_res_id) {
            // Select online outlet/platform
            selectResult = await petpoojaClient({
                req,
                endpoint: "/api/v1/menu/platforms/select",
                method: "POST",
                data: {
                    client_id: Number(client_id),
                    mapped_res_id: Number(mapped_res_id),
                },
            });
        }

        // 1. Fetch updated session state
        let sessionData = {};
        try {
            const sessionRes = await petpoojaClient({
                req,
                endpoint: "/api/v1/session/me",
                method: "GET",
            });
            sessionData = sessionRes?.data || sessionRes || {};
        } catch (sessErr) {
            console.warn("Could not reload session/me:", sessErr?.message);
        }

        // 2. Fetch integration outlets to resolve names
        let integrationOutlets = [];
        try {
            const intRes = await petpoojaClient({
                req,
                endpoint: "/api/v1/menu/trigger/integration-outlets?mode=grid",
                method: "GET",
            });
            integrationOutlets = intRes?.data || [];
        } catch (e) {}

        // 3. Determine active platform selection reliably
        const isReset = reset || Number(client_id) === -1 || Number(client_id) === 0;
        const rawSelection = (!isReset && client_id && mapped_res_id)
            ? (selectResult?.data?.selection || sessionData?.platformSelection || { client_id, mapped_res_id })
            : sessionData?.platformSelection;

        const currentClientId = isReset ? -1 : Number(
            rawSelection?.client_id ??
            rawSelection?.clientId ??
            rawSelection?.userId ??
            client_id
        );
        const currentMappedId = isReset ? -1 : Number(
            rawSelection?.mapped_res_id ??
            rawSelection?.mappedResId ??
            rawSelection?.mappedId ??
            mapped_res_id
        );

        let activeMenuPlatform = "Base Menu (In-House)";
        const hasPlatformSelection = !isReset && !isNaN(currentClientId) && currentClientId > 0 && !isNaN(currentMappedId) && currentMappedId > 0;

        if (hasPlatformSelection) {
            const matchedChannel = (Array.isArray(integrationOutlets) ? integrationOutlets : []).find(
                (ch) => ch.userId === currentClientId
            );

            if (matchedChannel) {
                const matchedOutlet = (matchedChannel.outlets || []).find(
                    (o) => o.mappedId === currentMappedId
                );
                if (matchedOutlet && matchedOutlet.restaurantName) {
                    activeMenuPlatform = `${matchedChannel.name} - ${matchedOutlet.restaurantName}`;
                } else {
                    activeMenuPlatform = matchedChannel.name;
                }
            } else {
                activeMenuPlatform = selectResult?.data?.selection?.restaurant_area_name || rawSelection?.restaurant_area_name || rawSelection?.name || "Online Platform";
            }
        }

        return NextResponse.json({
            success: true,
            message: `Switched Petpooja to ${activeMenuPlatform}`,
            data: {
                restaurantId: sessionData.restaurantId || String(resId),
                platformSelection: hasPlatformSelection ? {
                    clientId: currentClientId,
                    client_id: currentClientId,
                    mappedResId: currentMappedId,
                    mapped_res_id: currentMappedId,
                    name: activeMenuPlatform,
                } : null,
                selection: selectResult?.data?.selection || null,
                activeMenuPlatform: activeMenuPlatform,
                isBaseMenu: !hasPlatformSelection,
                integrationOutlets: Array.isArray(integrationOutlets) ? integrationOutlets : [],
                session: sessionData,
            },
        });
    } catch (error) {
        console.error("Petpooja Platform Switch Error:", error);
        return NextResponse.json(
            {
                success: false,
                message: error?.message || "Failed to switch Petpooja menu platform",
            },
            { status: 500 }
        );
    }
}
