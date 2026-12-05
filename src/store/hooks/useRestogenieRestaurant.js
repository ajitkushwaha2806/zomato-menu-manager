import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api/axios";
import { API_ENDPOINTS } from "@/services/api-endpoints";
import CookieStorage from "@/services/cookie";

export const RESTOGENIE_RESTAURANT_QUERY_KEY = ["restogenie-restaurant"];

export default function useRestogenieRestaurant() {
    const accountKey = typeof window !== "undefined" ? (CookieStorage.getRestogenieAccount() || "") : "";
    const query = useQuery({
        queryKey: [...RESTOGENIE_RESTAURANT_QUERY_KEY, accountKey],
        queryFn: async () => {
            const { data } = await api.get(API_ENDPOINTS.ACCOUNTS.RESTOGENIE_RESTAURANTS);
            return data;
        },
        enabled: typeof window !== "undefined" && !!CookieStorage.getRestogenieAccount(),
        retry: false,
    });

    return {
        restaurants: query.data,
        isLoading: query.isLoading,
        isFetching: query.isFetching,
        isError: query.isError,
        error: query.error,
        refetch: query.refetch,
    };
}
