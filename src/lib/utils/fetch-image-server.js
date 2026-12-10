import axios from "axios";
import fs from "fs/promises";
import path from "path";

const DEFAULT_HEADERS = {
    "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
};

/**
 * Unwrap proxy/Google-imgres URLs so server-side uploads always fetch the complete, uncropped source image.
 */
export function normalizeExternalImageUrl(rawUrl) {
    let urlToFetch = String(rawUrl || "").trim();
    if (!urlToFetch) return "";

    if (urlToFetch.includes("/api/image/proxy")) {
        try {
            const parsed = new URL(urlToFetch, "http://localhost");
            const original = parsed.searchParams.get("url");
            if (original) urlToFetch = original;
        } catch {
            // Keep original if parsing fails
        }
    }

    try {
        const parsed = new URL(urlToFetch);
        if (parsed.hostname.includes("google.") && parsed.pathname === "/imgres") {
            const imgurl = parsed.searchParams.get("imgurl");
            if (imgurl) {
                urlToFetch = imgurl.startsWith("http") ? imgurl : decodeURIComponent(imgurl);
            }
        }
    } catch {
        // Relative path or non-standard URL
    }

    return urlToFetch;
}

/**
 * Download an image buffer reliably on the server without cropping or resizing.
 * Supports local `/uploads/...` files, `fetch` with browser headers + Referer, and `axios` fallback.
 */
export async function fetchExternalImageBuffer(rawUrl, timeoutMs = 10000) {
    const urlToFetch = normalizeExternalImageUrl(rawUrl);
    if (!urlToFetch) {
        throw new Error("Missing image URL");
    }

    // Handle local /uploads/... paths directly from public/ without HTTP round-trip
    if (urlToFetch.startsWith("/uploads/")) {
        const safeRel = urlToFetch.replace(/^\/+/, "");
        const localPath = path.resolve(process.cwd(), "public", safeRel);
        const publicRoot = path.resolve(process.cwd(), "public");
        if (!localPath.startsWith(publicRoot + path.sep)) {
            throw new Error("Invalid local image path");
        }
        const buffer = await fs.readFile(localPath);
        const ext = path.extname(localPath).toLowerCase();
        const contentType =
            ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
        return { buffer, contentType, resolvedUrl: urlToFetch };
    }

    let originReferer = "";
    try {
        originReferer = `${new URL(urlToFetch).origin}/`;
    } catch {
        // Ignore invalid URL
    }

    const headerVariants = [
        DEFAULT_HEADERS,
        ...(originReferer ? [{ ...DEFAULT_HEADERS, Referer: originReferer }] : []),
    ];

    let lastError = null;

    for (const headers of headerVariants) {
        try {
            const res = await fetch(urlToFetch, {
                signal: AbortSignal.timeout(timeoutMs),
                headers,
            });
            if (res.ok) {
                const contentTypeRaw = res.headers.get("content-type") || "image/jpeg";
                const contentType = contentTypeRaw.split(";")[0].trim().toLowerCase();
                const buffer = Buffer.from(await res.arrayBuffer());
                if (buffer.length > 0) {
                    return { buffer, contentType, resolvedUrl: urlToFetch };
                }
            }
            lastError = new Error(`Failed to fetch image from external source. Status: ${res.status}`);
        } catch (err) {
            lastError = err;
        }
    }

    // Fallback to axios (handles certain TLS/chunked-encoding servers better than undici fetch)
    for (const headers of headerVariants) {
        try {
            const axiosRes = await axios.get(urlToFetch, {
                responseType: "arraybuffer",
                timeout: timeoutMs,
                headers,
            });
            const contentTypeRaw = axiosRes.headers?.["content-type"] || "image/jpeg";
            const contentType = String(contentTypeRaw).split(";")[0].trim().toLowerCase();
            const buffer = Buffer.from(axiosRes.data);
            if (buffer.length > 0) {
                return { buffer, contentType, resolvedUrl: urlToFetch };
            }
        } catch (err) {
            lastError = err;
        }
    }

    throw lastError || new Error("Failed to fetch image from external source");
}
