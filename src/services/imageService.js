import { uploadZomatoImage } from "./zomatoImageService";
import { uploadSwiggyImage } from "./swiggyImageService";
import { uploadPetpoojaImage } from "./petpoojaImageService";
import { uploadOwnlyImage } from "./ownlyImageService";
import { uploadRestogenieImage } from "./restogenieImageService";

export function resolveUncroppedImageUrl(input) {
    let raw = typeof input === "string"
        ? input
        : (input?.image_url || input?.url || input?.image || input?.fallback_thumb_url || input?.optimised_image_url || input?.thumb_url || input?.thumbUrl || "");

    if (!raw || typeof raw !== "string") return "";

    // Unwrap /api/image/proxy?url=...&w=320&format=webp so platforms never receive cropped 320px thumbnails
    if (raw.includes("/api/image/proxy")) {
        try {
            const parsed = new URL(raw, "http://localhost");
            const original = parsed.searchParams.get("url");
            if (original) raw = original;
        } catch {
            // Keep raw if URL parsing fails
        }
    }

    return raw;
}

async function executePlatformUpload(activePlatform, activeResId, input, itemName, itemId) {
    if (activePlatform === "petpooja") {
        return await uploadPetpoojaImage(activeResId, input, itemName, itemId);
    } else if (activePlatform === "ownly") {
        return await uploadOwnlyImage(activeResId, input, itemName, itemId);
    } else if (activePlatform === "restogenie") {
        return await uploadRestogenieImage(activeResId, input, itemName, itemId);
    } else if (activePlatform === "swiggy") {
        try {
            const uploadRes = await uploadSwiggyImage(activeResId, input, itemName);
            if (uploadRes.success && uploadRes.file_url) {
                return {
                    success: true,
                    mediaArray: [{
                        mediaId: uploadRes.stableDiffusion?.data?.image_id || null,
                        url: uploadRes.file_url,
                        mediaType: "PHOTO",
                        source: "SWIGGY_IMAGE_UPLOAD",
                        isNewlyUploaded: true,
                        isUploading: false
                    }]
                };
            } else {
                return { success: false, message: uploadRes.message || "Swiggy upload failed" };
            }
        } catch (err) {
            return { success: false, message: err?.response?.data?.message || err.message || "Swiggy upload failed" };
        }
    } else {
        return await uploadZomatoImage(activeResId, input);
    }
}

async function fetchImageAsFileInBrowser(imageUrl) {
    const candidates = [
        () => fetch(imageUrl, { mode: "cors" }),
        () => fetch(`/api/image/proxy?url=${encodeURIComponent(imageUrl)}`),
    ];

    for (const attempt of candidates) {
        try {
            const res = await attempt();
            if (!res.ok) continue;
            const blob = await res.blob();
            if (blob && blob.size > 0 && (!blob.type || blob.type.startsWith("image/"))) {
                const type = blob.type || "image/jpeg";
                const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
                return new File([blob], `upload-image.${ext}`, { type, lastModified: Date.now() });
            }
        } catch {
            // Try next candidate
        }
    }
    return null;
}

export function getUncroppedImageCandidates(input) {
    if (!input) return [];
    if (typeof input === "string") {
        const resolved = resolveUncroppedImageUrl(input);
        return resolved ? [resolved] : [];
    }
    const rawList = [
        input.image_url,
        input.url,
        input.image,
        input.optimised_image_url,
        input.fallback_thumb_url,
        input.thumb_url,
        input.thumbUrl,
    ];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const resolved = resolveUncroppedImageUrl(item);
        if (resolved && !seen.has(resolved)) {
            seen.add(resolved);
            out.push(resolved);
        }
    }
    return out;
}

export const uploadPlatformImage = async (
    activePlatform,
    activeResId,
    fileOrUrl,
    itemName = "Unknown Item",
    itemId = null,
    fallbackUrls = []
) => {
    const resolvedInput = typeof fileOrUrl === "string" ? resolveUncroppedImageUrl(fileOrUrl) : fileOrUrl;
    let result = await executePlatformUpload(activePlatform, activeResId, resolvedInput, itemName, itemId);

    const isDownloadError = (res) =>
        !res?.success &&
        /403|404|failed to fetch|could not download|failed to download|status code/i.test(res?.message || "");

    if (isDownloadError(result) && typeof resolvedInput === "string") {
        const extraCandidates = Array.isArray(fallbackUrls)
            ? fallbackUrls.map(resolveUncroppedImageUrl).filter((u) => u && u !== resolvedInput)
            : [];

        // 1. Try any fallback URLs (e.g. AVIF optimised_image_url when main JPEG was deleted)
        for (const candidateUrl of extraCandidates) {
            result = await executePlatformUpload(activePlatform, activeResId, candidateUrl, itemName, itemId);
            if (result?.success || !isDownloadError(result)) {
                return result;
            }
        }

        // 2. Fallback: fetch uncropped image in the browser and upload as File
        if (typeof window !== "undefined") {
            for (const candidateUrl of [resolvedInput, ...extraCandidates]) {
                const browserFile = await fetchImageAsFileInBrowser(candidateUrl);
                if (browserFile) {
                    return await executePlatformUpload(activePlatform, activeResId, browserFile, itemName, itemId);
                }
            }
        }
    }

    return result;
};
