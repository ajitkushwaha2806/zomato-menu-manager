import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import sharp from 'sharp';

// Prevent libvips from retaining large internal caches in RAM on low-memory devices
sharp.cache(false);

const thumbCache = new Map();
const MAX_THUMB_CACHE = 400;
const THUMB_TTL_MS = 30 * 60 * 1000;
const inFlightRequests = new Map();

const DISK_CACHE_DIR = path.join(os.homedir(), '.cache', 'menufy-image-proxy');
const MAX_DISK_CACHE_FILES = 25000;
const PRUNE_CHECK_INTERVAL = 200;
const MAX_CONCURRENT_SHARP = 3;
let activeSharpJobs = 0;
const sharpWaitQueue = [];
let diskDirPromise = null;
let diskWritesSincePrune = 0;
let isPruningDiskCache = false;

function runWithSharpLimit(task) {
    if (activeSharpJobs < MAX_CONCURRENT_SHARP) {
        activeSharpJobs++;
        return Promise.resolve()
            .then(task)
            .finally(() => {
                activeSharpJobs--;
                const next = sharpWaitQueue.shift();
                if (next) next();
            });
    }
    return new Promise((resolve, reject) => {
        sharpWaitQueue.push(() => {
            activeSharpJobs++;
            Promise.resolve()
                .then(task)
                .then(resolve, reject)
                .finally(() => {
                    activeSharpJobs--;
                    const next = sharpWaitQueue.shift();
                    if (next) next();
                });
        });
    });
}

function getCacheHash(key) {
    return crypto.createHash('sha1').update(key).digest('hex');
}

function getCacheMeta(format, width) {
    const normalized = format?.toLowerCase();
    if (normalized === 'jpeg' || normalized === 'jpg') {
        return { contentType: 'image/jpeg', ext: 'jpg' };
    }
    const shouldResize = Boolean(width && Number.isFinite(width) && width >= 64 && width <= 1200);
    if (normalized === 'webp' || shouldResize) {
        return { contentType: 'image/webp', ext: 'webp' };
    }
    return null;
}

function ensureDiskCacheDir() {
    if (!diskDirPromise) {
        diskDirPromise = fs.mkdir(DISK_CACHE_DIR, { recursive: true }).catch((err) => {
            diskDirPromise = null;
            throw err;
        });
    }
    return diskDirPromise;
}

async function readDiskCache(hash, ext) {
    try {
        const filePath = path.join(DISK_CACHE_DIR, `${hash}.${ext}`);
        return await fs.readFile(filePath);
    } catch {
        return null;
    }
}

async function pruneDiskCacheIfNeeded() {
    if (isPruningDiskCache) return;
    isPruningDiskCache = true;
    try {
        const entries = await fs.readdir(DISK_CACHE_DIR, { withFileTypes: true });
        const cacheFiles = entries
            .filter((e) => e.isFile() && !e.name.endsWith('.tmp'))
            .map((e) => e.name);

        if (cacheFiles.length <= MAX_DISK_CACHE_FILES) return;

        const targetKeep = MAX_DISK_CACHE_FILES - 2000;
        const toDeleteCount = cacheFiles.length - targetKeep;
        const withTimes = await Promise.all(
            cacheFiles.map(async (name) => {
                const filePath = path.join(DISK_CACHE_DIR, name);
                try {
                    const stat = await fs.stat(filePath);
                    return { filePath, mtimeMs: stat.mtimeMs };
                } catch {
                    return null;
                }
            })
        );

        const oldest = withTimes
            .filter(Boolean)
            .sort((a, b) => a.mtimeMs - b.mtimeMs)
            .slice(0, toDeleteCount);

        await Promise.allSettled(oldest.map((item) => fs.unlink(item.filePath)));
    } catch {
        // Best-effort cleanup
    } finally {
        isPruningDiskCache = false;
    }
}

async function writeDiskCache(hash, ext, buffer) {
    try {
        await ensureDiskCacheDir();
        const filePath = path.join(DISK_CACHE_DIR, `${hash}.${ext}`);
        const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tempPath, buffer);
        await fs.rename(tempPath, filePath);

        diskWritesSincePrune++;
        if (diskWritesSincePrune >= PRUNE_CHECK_INTERVAL) {
            diskWritesSincePrune = 0;
            void pruneDiskCacheIfNeeded();
        }
    } catch {
        // Disk cache is best-effort; never fail the response
    }
}

function setCache(key, value) {
    if (thumbCache.size >= MAX_THUMB_CACHE) {
        const oldestKey = thumbCache.keys().next().value;
        if (oldestKey) thumbCache.delete(oldestKey);
    }
    thumbCache.set(key, { ...value, timestamp: Date.now() });
}

async function fetchAndProcessImage(imageUrl, width, format) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
        const res = await fetch(imageUrl, {
            signal: controller.signal,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
            },
        });

        if (!res.ok) {
            return { errorStatus: res.status, errorText: res.statusText };
        }

        let contentType = res.headers.get('content-type') || 'image/jpeg';
        let buffer = Buffer.from(await res.arrayBuffer());

        const shouldResize = width && Number.isFinite(width) && width >= 64 && width <= 1200;
        const normalizedFormat = format?.toLowerCase();

        if (shouldResize || normalizedFormat === 'webp' || normalizedFormat === 'jpeg' || normalizedFormat === 'jpg') {
            try {
                const processed = await runWithSharpLimit(async () => {
                    let pipeline = sharp(buffer);
                    if (shouldResize) {
                        pipeline = pipeline.resize(width, width, {
                            fit: 'cover',
                            withoutEnlargement: true,
                        });
                    }
                    if (normalizedFormat === 'webp') {
                        return {
                            buffer: await pipeline.webp({ quality: 76 }).toBuffer(),
                            contentType: 'image/webp',
                        };
                    }
                    if (normalizedFormat === 'jpeg' || normalizedFormat === 'jpg') {
                        return {
                            buffer: await pipeline.jpeg({ quality: 86 }).toBuffer(),
                            contentType: 'image/jpeg',
                        };
                    }
                    if (shouldResize) {
                        return {
                            buffer: await pipeline.webp({ quality: 76 }).toBuffer(),
                            contentType: 'image/webp',
                        };
                    }
                    return null;
                });

                if (processed) {
                    buffer = processed.buffer;
                    contentType = processed.contentType;
                }
            } catch (sharpError) {
                console.warn('Proxy Sharp processing failed, returning original:', sharpError.message);
            }
        }

        return { buffer, contentType };
    } finally {
        clearTimeout(timeout);
    }
}

export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const imageUrl = searchParams.get('url');

        if (!imageUrl) {
            return new NextResponse('Missing url parameter', { status: 400 });
        }

        const parsed = new URL(imageUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
            return new NextResponse('Invalid protocol', { status: 400 });
        }

        const widthParam = searchParams.get('w');
        const width = widthParam ? Number.parseInt(widthParam, 10) : null;
        const format = searchParams.get('format') || searchParams.get('convertTo') || '';
        const cacheKey = `${imageUrl}__w=${width || 'orig'}__f=${format || 'orig'}`;

        // Only cache resized/optimized thumbnails to keep RAM & disk footprint small
        const isCacheable = Boolean(width && width <= 600);
        const cacheMeta = isCacheable ? getCacheMeta(format, width) : null;
        const cacheControl = isCacheable
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=86400, stale-while-revalidate=604800';

        if (isCacheable) {
            const cached = thumbCache.get(cacheKey);
            if (cached && Date.now() - cached.timestamp < THUMB_TTL_MS) {
                return new NextResponse(cached.buffer, {
                    status: 200,
                    headers: {
                        'Content-Type': cached.contentType,
                        'Cache-Control': cacheControl,
                        'X-Proxy-Cache': 'HIT-RAM',
                    },
                });
            }

            if (cacheMeta) {
                const hash = getCacheHash(cacheKey);
                const diskBuffer = await readDiskCache(hash, cacheMeta.ext);
                if (diskBuffer) {
                    setCache(cacheKey, { buffer: diskBuffer, contentType: cacheMeta.contentType });
                    return new NextResponse(diskBuffer, {
                        status: 200,
                        headers: {
                            'Content-Type': cacheMeta.contentType,
                            'Cache-Control': cacheControl,
                            'X-Proxy-Cache': 'HIT-DISK',
                        },
                    });
                }
            }
        }

        let promise = inFlightRequests.get(cacheKey);
        if (!promise) {
            promise = fetchAndProcessImage(imageUrl, width, format).finally(() => {
                inFlightRequests.delete(cacheKey);
            });
            inFlightRequests.set(cacheKey, promise);
        }

        const result = await promise;

        if (result.errorStatus) {
            return new NextResponse(`Failed to fetch image: ${result.errorText}`, { status: result.errorStatus });
        }

        if (isCacheable && result.buffer && result.buffer.length < 300 * 1024) {
            setCache(cacheKey, { buffer: result.buffer, contentType: result.contentType });
            if (cacheMeta && result.contentType === cacheMeta.contentType) {
                const hash = getCacheHash(cacheKey);
                void writeDiskCache(hash, cacheMeta.ext, result.buffer);
            }
        }

        return new NextResponse(result.buffer, {
            status: 200,
            headers: {
                'Content-Type': result.contentType,
                'Cache-Control': cacheControl,
                'X-Proxy-Cache': 'MISS',
            },
        });
    } catch (error) {
        console.error('Image proxy error:', error);
        return new NextResponse(error.message || 'Internal server error', {
            status: error?.name === 'AbortError' ? 504 : 500,
        });
    }
}
