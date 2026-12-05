import api from "@/lib/api/axios";

/**
 * Uploads an image to RestoGenie for a specific restaurant & item ID.
 *
 * @param {string|number} activeResId - Restaurant/Store ID
 * @param {File|string} fileOrUrl - File instance or external image URL string
 * @param {string} itemName - Item name
 * @param {string|number} itemId - RestoGenie item ID
 * @returns {Promise<{success: boolean, mediaArray?: Array, message?: string, url?: string}>}
 */
export const uploadRestogenieImage = async (activeResId, fileOrUrl, itemName = "item", itemId = null) => {
    try {
        const formData = new FormData();
        if (typeof fileOrUrl === "string") {
            formData.append("imageUrl", fileOrUrl);
        } else {
            formData.append("file", fileOrUrl);
        }
        formData.append("itemName", itemName);
        if (itemId) {
            formData.append("itemId", itemId);
        }

        const response = await api.post(`/api/menu/${activeResId}/restogenie/upload-image`, formData, {
            headers: {
                "Content-Type": undefined,
            },
        });

        const result = response.data;
        if (result?.success) {
            const displayUrl = result.url || result.displayUrl || (typeof fileOrUrl === "string" ? fileOrUrl : "");
            const mediaObj = {
                ...(result.imageId ? { mediaId: result.imageId } : {}),
                tempReferenceId: `temp-${crypto.randomUUID()}`,
                url: displayUrl,
                thumbUrl: displayUrl,
                sourceUrl: typeof fileOrUrl === "string" ? fileOrUrl : (result.sourceUrl || ""),
                mediaType: "PHOTO",
                source: "RESTOGENIE_IMAGE_UPLOAD",
                isNewlyUploaded: true,
                isUploading: false,
            };

            return {
                success: true,
                mediaArray: displayUrl ? [mediaObj] : [],
                url: displayUrl,
                imageUrl: displayUrl,
                message: result.message,
                data: result.data,
            };
        }

        return {
            success: false,
            message: result?.message || "RestoGenie image upload failed",
        };
    } catch (error) {
        console.error("RestoGenie Image Upload Error:", error);
        return {
            success: false,
            message: error?.response?.data?.message || error.message || "Failed to upload image to RestoGenie",
        };
    }
};

/**
 * Deletes an image on RestoGenie by its itemImages ID.
 *
 * @param {string|number} activeResId - Restaurant/Store ID
 * @param {string|number} imageId - RestoGenie item image ID (e.g. 73642)
 * @param {string|number|null} [itemId] - Optional item ID for local DB sync
 * @returns {Promise<{success: boolean, message?: string, data?: any}>}
 */
export const deleteRestogenieImage = async (activeResId, imageId, itemId = null) => {
    try {
        const query = itemId ? `?itemId=${encodeURIComponent(String(itemId))}` : "";
        const response = await api.delete(
            `/api/menu/${activeResId}/restogenie/item-images/${encodeURIComponent(String(imageId))}${query}`
        );
        return {
            success: Boolean(response.data?.success),
            message: response.data?.message,
            data: response.data?.data,
        };
    } catch (error) {
        console.error("RestoGenie Image Delete Error:", error);
        return {
            success: false,
            message: error?.response?.data?.message || error.message || "Failed to delete image on RestoGenie",
        };
    }
};
