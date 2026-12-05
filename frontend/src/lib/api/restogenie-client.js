import axios from "axios";
import crypto from "crypto";
import dbConnect from "@/lib/dbConnect";
import RestogenieCredential from "@/model/restogenieCredential";

const RESTOGENIE_BASE_URL = "https://live.restogenie.in";
const MOBILE_USER_AGENT =
    "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Mobile Safari/537.36";

function buildRestogenieHeaders(extraHeaders = {}) {
    return {
        "Accept": "application/json",
        "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
        "Connection": "keep-alive",
        "Origin": RESTOGENIE_BASE_URL,
        "Referer": `${RESTOGENIE_BASE_URL}/erp/app/pos/`,
        "User-Agent": MOBILE_USER_AGENT,
        "X-Request-Id": crypto.randomBytes(16).toString("hex"),
        "X-Trace-Id": crypto.randomBytes(16).toString("hex"),
        ...extraHeaders,
    };
}

export function extractRestogenieToken(respData, respHeaders = {}) {
    const authHeader = respHeaders?.authorization || respHeaders?.Authorization;
    if (typeof authHeader === "string" && authHeader.trim()) {
        return authHeader.replace(/^Bearer\s+/i, "").trim();
    }
    if (typeof respData === "string" && respData.trim().startsWith("eyJ")) {
        return respData.trim();
    }
    if (respData && typeof respData === "object") {
        const candidates = [
            respData.token,
            respData.jwt,
            respData.access_token,
            respData.accessToken,
            respData.authToken,
            respData.id_token,
            respData.data?.token,
            respData.data?.jwt,
            respData.data?.access_token,
            respData.data?.accessToken,
            respData.result?.token,
            respData.result?.jwt,
        ];
        for (const candidate of candidates) {
            if (typeof candidate === "string" && candidate.trim()) {
                return candidate.replace(/^Bearer\s+/i, "").trim();
            }
        }
    }
    return "";
}

export function extractCookieString(setCookieHeader) {
    if (Array.isArray(setCookieHeader)) {
        return setCookieHeader.map((c) => String(c).split(";")[0].trim()).filter(Boolean).join("; ");
    }
    if (typeof setCookieHeader === "string") {
        return setCookieHeader.split(";")[0].trim();
    }
    return "";
}

export async function loginRestogenie({ accountName, username, password } = {}) {
    await dbConnect();

    let creds = null;
    if (!username || !password) {
        creds = accountName
            ? await RestogenieCredential.findOne({ name: accountName })
            : await RestogenieCredential.findOne().sort({ updatedAt: -1 });

        if (!creds) {
            throw new Error(
                accountName
                    ? `RestoGenie credentials for '${accountName}' not found in database.`
                    : "No RestoGenie credentials found in database."
            );
        }
        username = creds.username;
        password = creds.password;
        accountName = creds.name;
    }

    const formBody = new URLSearchParams({
        username: String(username),
        password: String(password),
    }).toString();

    const loginResp = await axios.post(
        `${RESTOGENIE_BASE_URL}/erp/authenticate`,
        formBody,
        {
            headers: buildRestogenieHeaders({
                "Content-Type": "application/x-www-form-urlencoded",
            }),
            validateStatus: () => true,
        }
    );

    const respData = loginResp.data;
    const isAuthFailed =
        loginResp.status >= 400 ||
        respData?.success === false ||
        respData?.status === false ||
        Boolean(respData?.error);

    if (isAuthFailed) {
        const err = new Error(
            respData?.message || respData?.error || "RestoGenie authentication failed."
        );
        err.status = loginResp.status >= 400 ? loginResp.status : 401;
        err.responseData = respData;
        throw err;
    }

    const token = extractRestogenieToken(respData, loginResp.headers);
    const cookie = extractCookieString(loginResp.headers?.["set-cookie"]);

    if (accountName && (token || cookie)) {
        await RestogenieCredential.findOneAndUpdate(
            { name: accountName },
            {
                ...(token ? { token } : {}),
                ...(cookie ? { cookie } : {}),
            }
        );
    }

    return {
        token,
        cookie,
        data: respData,
        accountName,
    };
}

export async function restogenieClient({
    req,
    endpoint,
    method = "GET",
    data = null,
    params = null,
    headers = {},
}) {
    await dbConnect();

    const accountName = req?.headers?.get("x-restogenie-account") || "";
    const headerCookie = req?.headers?.get("x-restogenie-cookie") || "";
    const headerToken = req?.headers?.get("x-restogenie-token") || "";

    let creds = null;
    if (accountName) {
        creds = await RestogenieCredential.findOne({ name: accountName });
    } else {
        creds = await RestogenieCredential.findOne().sort({ updatedAt: -1 });
    }

    let token = headerToken || creds?.token || "";
    let cookie = headerCookie || creds?.cookie || "";

    if (!token && !cookie) {
        const auth = await loginRestogenie({ accountName: accountName || creds?.name });
        token = auth.token;
        cookie = auth.cookie;
    }

    const execute = async (authToken, authCookie) => {
        return await axios({
            baseURL: RESTOGENIE_BASE_URL,
            url: endpoint,
            method,
            data,
            params,
            headers: buildRestogenieHeaders({
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
                ...(authCookie ? { Cookie: authCookie } : {}),
                ...headers,
            }),
        });
    };

    try {
        const response = await execute(token, cookie);
        return {
            success: true,
            data: response.data,
            status: response.status,
        };
    } catch (error) {
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
            const auth = await loginRestogenie({ accountName: accountName || creds?.name });
            const retryResponse = await execute(auth.token, auth.cookie);
            return {
                success: true,
                data: retryResponse.data,
                status: retryResponse.status,
            };
        }
        throw error;
    }
}
