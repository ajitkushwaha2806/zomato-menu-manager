import { NextResponse } from "next/server";
import FormDataNode from "form-data";
import sharp from "sharp";
import axios from "axios";
import fs from "fs";
import path from "path";
import dbConnect from "@/lib/dbConnect";
import Menu from "@/model/menu";
import { restogenieClient } from "@/lib/api/restogenie-client";

export const dynamic = "force-dynamic";

const erpStoreIdCache = new Map();

async function resolveErpStoreId(req, webSiteAppId) {
    const key = String(webSiteAppId);
    if (erpStoreIdCache.has(key)) {
        return erpStoreIdCache.get(key);
    }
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
        if (Array.isArray(list)) {
            const matched = list.find((s) =>
                [s?.webSiteAppId, s?.websiteAppId, s?.storeRefId, s?.ere4uStoreId, s?.id, s?.storeId]
                    .map((v) => String(v ?? ""))
                    .includes(key)
            );
            const erpId = matched?.id ?? matched?.storeId;
            if (erpId) {
                erpStoreIdCache.set(key, String(erpId));
                return String(erpId);
            }
        }
    } catch (err) {
        console.warn("Could not resolve RestoGenie ERP storeId for image-compress:", err?.message);
    }
    return key;
}

function extractUploadedUrl(respData) {
    if (!respData) return "";
    if (typeof respData === "string" && respData.trim().startsWith("http")) {
        return respData.trim();
    }
    if (typeof respData === "object") {
        const candidates = [
            respData.url,
            respData.imageUrl,
            respData.image_url,
            respData.fileUrl,
            respData.file_url,
            respData.image,
            respData.data?.url,
            respData.data?.imageUrl,
            respData.data?.image_url,
            respData.data?.fileUrl,
            respData.data?.image,
            respData.result?.url,
            respData.result?.imageUrl,
            Array.isArray(respData.images) ? respData.images[0]?.url || respData.images[0] : "",
            Array.isArray(respData.data?.images) ? respData.data.images[0]?.url || respData.data.images[0] : "",
        ];
        for (const candidate of candidates) {
            if (typeof candidate === "string" && candidate.trim()) {
                return candidate.trim();
            }
        }
    }
    return "";
}

async function syncImageToDb(resId, itemId, uploadedUrl, sourceUrl = "", imageId = null) {
    if (!resId || !itemId || !uploadedUrl) return;
    try {
        await dbConnect();
        const menuDoc = await Menu.findOne({ resId: String(resId), platform: "restogenie" });
        if (menuDoc && Array.isArray(menuDoc.menu)) {
            let updatedInDb = false;
            for (const category of menuDoc.menu) {
                for (const sub of category.sub_category || []) {
                    for (const it of sub.items || []) {
                        if (String(it.id) === String(itemId)) {
                            it.media = [
                                {
                                    ...(imageId ? { mediaId: imageId } : {}),
                                    url: uploadedUrl,
                                    thumbUrl: uploadedUrl,
                                    sourceUrl: sourceUrl || "",
                                    mediaType: "PHOTO",
                                    source: "RESTOGENIE_IMAGE_UPLOAD",
                                    isNewlyUploaded: true,
                                    isUploading: false,
                                },
                            ];
                            it.imageUrl = uploadedUrl;
                            it.image_url = uploadedUrl;
                            updatedInDb = true;
                            break;
                        }
                    }
                    if (updatedInDb) break;
                }
                if (updatedInDb) break;
            }
            if (updatedInDb) {
                await Menu.updateOne(
                    { _id: menuDoc._id },
                    { $set: { menu: menuDoc.menu } }
                );
            }
        }
    } catch (dbErr) {
        console.warn("Could not sync updated RestoGenie item image to MongoDB:", dbErr?.message);
    }
}

export async function POST(req, { params }) {
    try {
        const { resId } = await params;
        if (!resId) {
            return NextResponse.json(
                { success: false, message: "Restaurant ID is required." },
                { status: 400 }
            );
        }

        const formData = await req.formData();
        const file = formData.get("file");
        const imageUrl = formData.get("imageUrl");
        const itemId = formData.get("itemId");

        if (!itemId) {
            return NextResponse.json(
                { success: false, message: "Item ID is required for RestoGenie image upload." },
                { status: 400 }
            );
        }

        if (!file && !imageUrl) {
            return NextResponse.json(
                { success: false, message: "No image file or image URL provided." },
                { status: 400 }
            );
        }

        let buffer = null;
        let filename = `${resId}_item_${itemId}_${Date.now()}.jpg`;
        let sourceUrl = "";

        if (file && typeof file.arrayBuffer === "function") {
            buffer = Buffer.from(await file.arrayBuffer());
            if (file.name) {
                const clean = file.name.replace(/[^a-zA-Z0-9_\-\.]/g, "_");
                filename = `${resId}_${clean}`;
            }
        } else if (imageUrl && typeof imageUrl === "string") {
            sourceUrl = imageUrl.trim();
            try {
                const res = await axios.get(sourceUrl, {
                    responseType: "arraybuffer",
                    timeout: 10000,
                    headers: {
                        "User-Agent":
                            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36",
                        Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
                    },
                });
                buffer = Buffer.from(res.data);
            } catch (dlErr) {
                console.error(`Failed to download image from external URL (${sourceUrl}):`, dlErr.message);
                return NextResponse.json(
                    {
                        success: false,
                        message: `Could not download image from external URL: ${dlErr.message}`,
                    },
                    { status: 400 }
                );
            }
        }

        if (!buffer || buffer.length === 0) {
            return NextResponse.json(
                { success: false, message: "Empty or invalid image data." },
                { status: 400 }
            );
        }

        try {
            buffer = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
            if (!filename.endsWith(".jpg") && !filename.endsWith(".jpeg")) {
                filename = `${filename.replace(/\.[^/.]+$/, "")}.jpg`;
            }
        } catch (sharpErr) {
            console.warn("Sharp image processing warning (RestoGenie):", sharpErr?.message);
        }

        // Step 1: Compress image via RestoGenie ERP image-compress/batch API
        try {
            const erpStoreId = await resolveErpStoreId(req, resId);
            const compressForm = new FormDataNode();
            compressForm.append("files", buffer, {
                filename,
                contentType: "image/jpeg",
            });

            const compressResp = await restogenieClient({
                req,
                endpoint: `/erp/api/v1/image-compress/batch?storeId=${encodeURIComponent(String(erpStoreId))}`,
                method: "POST",
                data: compressForm,
                headers: {
                    ...compressForm.getHeaders(),
                },
            });

            const compressedList = Array.isArray(compressResp?.data)
                ? compressResp.data
                : Array.isArray(compressResp?.data?.data)
                ? compressResp.data.data
                : [];
            const firstCompressed = compressedList[0];
            if (firstCompressed?.bytesBase64) {
                buffer = Buffer.from(firstCompressed.bytesBase64, "base64");
                if (firstCompressed.fileName) {
                    filename = firstCompressed.fileName;
                }
            }
        } catch (compressErr) {
            console.warn("RestoGenie image-compress warning, continuing with JPEG buffer:", compressErr?.message);
        }

        // Step 2: Upload compressed image to ere4u item/upload-images/{itemId}/{resId}
        const uploadForm = new FormDataNode();
        uploadForm.append("file", buffer, {
            filename,
            contentType: "image/jpeg",
        });

        const uploadUrl = `https://www.ere4u.in/thirdparty/ere4u-staging/item/upload-images/${encodeURIComponent(
            String(itemId)
        )}/${encodeURIComponent(String(resId))}`;

        const uploadResp = await axios.post(uploadUrl, uploadForm, {
            headers: {
                Accept: "application/json, text/plain, */*",
                "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
                Connection: "keep-alive",
                Origin: "https://live.restogenie.in",
                Referer: "https://live.restogenie.in/",
                "User-Agent":
                    "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Mobile Safari/537.36",
                ...uploadForm.getHeaders(),
            },
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            validateStatus: () => true,
        });

        const respData = uploadResp.data;
        if (uploadResp.status >= 400 || respData?.success === false || respData?.status === false) {
            return NextResponse.json(
                {
                    success: false,
                    message:
                        respData?.message ||
                        respData?.error ||
                        `RestoGenie image upload failed (HTTP ${uploadResp.status})`,
                    data: respData,
                },
                { status: uploadResp.status >= 400 ? uploadResp.status : 500 }
            );
        }

        // Step 3: Fetch updated item by ID to get itemImages (id, img_url, img_name)
        let uploadedUrl = extractUploadedUrl(respData);
        let uploadedImageId = respData?.id || respData?.imageId || respData?.data?.id || null;
        let updatedItemData = null;

        try {
            const itemResp = await axios.get(
                `https://www.ere4u.in/thirdparty/ere4u-staging/item/${encodeURIComponent(String(itemId))}`,
                {
                    headers: {
                        Accept: "application/json, text/plain, */*",
                        Origin: "https://live.restogenie.in",
                        Referer: "https://live.restogenie.in/",
                    },
                    timeout: 7000,
                }
            );
            updatedItemData = itemResp.data || null;
            const images = updatedItemData?.itemImages;
            if (Array.isArray(images) && images.length > 0) {
                const latest = images[images.length - 1];
                uploadedImageId = latest?.id || uploadedImageId;
                if (latest?.img_url && latest?.img_name) {
                    uploadedUrl = `${latest.img_url.replace(/\/$/, "")}/${encodeURIComponent(latest.img_name)}`;
                } else if (latest?.img_url) {
                    uploadedUrl = latest.img_url;
                }
            }
        } catch (fetchErr) {
            console.warn("Could not fetch updated RestoGenie item details:", fetchErr?.message);
        }

        // Save a local public copy so dragged/dropped files remain viewable even if ere4u staging URL returns 404
        let localPublicUrl = "";
        try {
            const uploadsDir = path.join(process.cwd(), "public", "uploads", "restogenie");
            if (!fs.existsSync(uploadsDir)) {
                fs.mkdirSync(uploadsDir, { recursive: true });
            }
            const safeLocalName = `${resId}_${itemId}_${uploadedImageId || Date.now()}.jpg`;
            fs.writeFileSync(path.join(uploadsDir, safeLocalName), buffer);
            localPublicUrl = `/uploads/restogenie/${safeLocalName}`;
        } catch (saveErr) {
            console.warn("Could not save local RestoGenie image copy:", saveErr?.message);
        }

        const reliableDisplayUrl =
            sourceUrl ||
            localPublicUrl ||
            uploadedUrl;

        await syncImageToDb(resId, itemId, reliableDisplayUrl, sourceUrl || localPublicUrl, uploadedImageId);

        return NextResponse.json({
            success: true,
            url: reliableDisplayUrl,
            displayUrl: reliableDisplayUrl,
            imageId: uploadedImageId,
            sourceUrl: sourceUrl || localPublicUrl,
            item: updatedItemData,
            data: respData,
            message: respData?.message || "Image uploaded to RestoGenie successfully",
        });
    } catch (error) {
        console.error("RestoGenie upload-image error:", error?.response?.data || error.message);
        return NextResponse.json(
            {
                success: false,
                message:
                    error?.response?.data?.message ||
                    error.message ||
                    "Failed to upload image to RestoGenie",
            },
            { status: error?.response?.status || 500 }
        );
    }
}
