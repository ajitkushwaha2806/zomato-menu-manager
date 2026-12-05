import { useState, useEffect, useRef, useMemo, useCallback } from "react";

/**
 * Progressively renders large lists in batches to keep low-end devices responsive.
 * Reveals additional batches automatically as the sentinel scrolls into view.
 *
 * @template T
 * @param {T[]} items
 * @param {number} [batchSize=48]
 * @returns {{ visibleItems: T[], hasMore: boolean, remaining: number, showMore: () => void, sentinelRef: import("react").RefObject<HTMLDivElement> }}
 */
export function useProgressiveRender(items, batchSize = 48) {
    const safeItems = Array.isArray(items) ? items : [];
    const [visibleCount, setVisibleCount] = useState(batchSize);
    const sentinelRef = useRef(null);

    useEffect(() => {
        setVisibleCount((prev) => {
            if (safeItems.length <= batchSize) return batchSize;
            return Math.min(Math.max(prev, batchSize), safeItems.length);
        });
    }, [safeItems.length, batchSize]);

    const hasMore = visibleCount < safeItems.length;

    useEffect(() => {
        if (!hasMore) return;
        const node = sentinelRef.current;
        if (!node || typeof IntersectionObserver === "undefined") return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) {
                    setVisibleCount((prev) => Math.min(prev + batchSize, safeItems.length));
                }
            },
            { rootMargin: "400px" }
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [hasMore, batchSize, safeItems.length]);

    const visibleItems = useMemo(
        () => safeItems.slice(0, visibleCount),
        [safeItems, visibleCount]
    );

    const showMore = useCallback(() => {
        setVisibleCount((prev) => Math.min(prev + batchSize, safeItems.length));
    }, [batchSize, safeItems.length]);

    return {
        visibleItems,
        hasMore,
        remaining: Math.max(0, safeItems.length - visibleCount),
        showMore,
        sentinelRef,
    };
}
