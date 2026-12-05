import { NextResponse } from "next/server";
import axios from "axios";
import dbConnect from "@/lib/dbConnect";
import Menu from "@/model/menu";

export const dynamic = "force-dynamic";

async function removeImageFromDb(resId, imageId, itemId = null) {
    if (!resId || !imageId) return;
    try {
        await dbConnect();
        const menuDoc = await Menu.findOne({ resId: String(resId), platform: "restogenie" });
        if (menuDoc && Array.isArray(menuDoc.menu)) {
            let updatedInDb = false;
            for (const category of menuDoc.menu) {
                for (const sub of category.sub_category || []) {
                    for (const it of sub.items || []) {
                        if (itemId && String(it.id) !== String(itemId)) continue;
                        if (Array.isArray(it.media)) {
                            const nextMedia = it.media.filter(
                                (m) => String(m?.mediaId ?? m?.id ?? "") !== String(imageId)
                            );
                            if (nextMedia.length !== it.media.length) {
                                it.media = nextMedia;
                                it.imageUrl = nextMedia[0]?.url || "";
                                it.image_url = nextMedia[0]?.url || "";
                                updatedInDb = true;
                            }
                        }
                    }
                }
            }
            if (updatedInDb) {
                await Menu.updateOne(
                    { _id: menuDoc._id },
                    { $set: { menu: menuDoc.menu } }
                );
            }
        }
    } catch (dbErr) {
        console.warn("Could not remove RestoGenie item image from MongoDB:", dbErr?.message);
    }
}

export async function DELETE(req, { params }) {
    try {
        const { resId, imageId } = await params;
        const { searchParams } = new URL(req.url);
        const itemId = searchParams.get("itemId");

        if (!imageId) {
            return NextResponse.json(
                { success: false, message: "Image ID is required." },
                { status: 400 }
            );
        }

        const deleteUrl = `https://www.ere4u.in/thirdparty/ere4u-staging/item-images/${encodeURIComponent(
            String(imageId)
        )}`;

        const deleteResp = await axios.delete(deleteUrl, {
            headers: {
                Accept: "application/json, text/plain, */*",
                "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
                Connection: "keep-alive",
                Origin: "https://live.restogenie.in",
                Referer: "https://live.restogenie.in/",
                "User-Agent":
                    "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Mobile Safari/537.36",
            },
            validateStatus: () => true,
        });

        const respData = deleteResp.data;
        if (deleteResp.status >= 400 || respData?.success === false || respData?.status === false) {
            return NextResponse.json(
                {
                    success: false,
                    message:
                        respData?.message ||
                        respData?.error ||
                        `RestoGenie image delete failed (HTTP ${deleteResp.status})`,
                    data: respData,
                },
                { status: deleteResp.status >= 400 ? deleteResp.status : 500 }
            );
        }

        await removeImageFromDb(resId, imageId, itemId);

        return NextResponse.json({
            success: true,
            message: respData?.message || "RestoGenie image deleted successfully",
            data: respData,
        });
    } catch (error) {
        console.error("RestoGenie delete-image error:", error?.response?.data || error.message);
        return NextResponse.json(
            {
                success: false,
                message:
                    error?.response?.data?.message ||
                    error.message ||
                    "Failed to delete image on RestoGenie",
            },
            { status: error?.response?.status || 500 }
        );
    }
}
