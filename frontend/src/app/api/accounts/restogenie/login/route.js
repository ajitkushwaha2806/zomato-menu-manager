import { NextResponse } from "next/server";
import { loginRestogenie } from "@/lib/api/restogenie-client";

export async function POST(request) {
    try {
        let body = {};
        try {
            const text = await request.text();
            if (text) {
                body = JSON.parse(text);
            }
        } catch (e) {}

        const { username, password, accountName } = body;

        if ((!username || !password) && !accountName) {
            return NextResponse.json(
                {
                    success: false,
                    message: "RestoGenie account name or credentials are required to authenticate.",
                },
                { status: 400 }
            );
        }

        const auth = await loginRestogenie({ accountName, username, password });

        return NextResponse.json({
            success: true,
            data: auth.data,
            token: auth.token,
            cookie: auth.cookie,
        });
    } catch (error) {
        console.error("Error in RestoGenie login:", error?.responseData || error.message);
        return NextResponse.json(
            {
                success: false,
                message: error?.message || "RestoGenie authentication error",
                data: error?.responseData,
            },
            { status: error?.status || error?.response?.status || 500 }
        );
    }
}
