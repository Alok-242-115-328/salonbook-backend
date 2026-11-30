import bcrypt from "bcryptjs";
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { rawDb } from "./db";
import { env } from "./env";
import { Router } from "express";
import { signToken } from "./utils/jwt";

const googleProvider =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          // 👈 রিডাইরেক্ট URI: Render URL (Google Cloud Console-এ এটিই দিতে হবে)
          redirectURI: `${env.SERVER_URL}/api/auth/callback/google`,
          prompt: "select_account" as const,
        },
      }
    : {};

function validatePassword(password: string) {
  if (password.length < 6) throw new Error("Password must be at least 6 characters.");
  if (!/[A-Z]/.test(password)) throw new Error("Password must include an uppercase letter.");
  if (!/[a-z]/.test(password)) throw new Error("Password must include a lowercase letter.");
}

const CLIENT_ORIGIN = "https://salonbook-eight.vercel.app";

export const auth = betterAuth({
  // 👈 baseURL: Vercel URL (Better Auth API Next.js-এ থাকে)
  baseURL: "https://salonbook-eight.vercel.app",

  trustedOrigins: [
    "https://salonbook-eight.vercel.app",
    "http://localhost:3000", // লোকাল টেস্টের জন্য
  ],

  appName: "SalonBook",
  secret: env.BETTER_AUTH_SECRET,
  database: mongodbAdapter(rawDb),

  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
      partitioned: true, // আপনার আগের লাইন
      path: "/",
    },
  },

  account: {
    skipStateCookieCheck: true,
    storeStateStrategy: "database",
    modelName: "account",
  },

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    requireEmailVerification: false,
    password: {
      hash: async (password: string) => {
        validatePassword(password);
        return bcrypt.hash(password, 10);
      },
      verify: async ({ password, hash }: { password: string; hash: string }) =>
        bcrypt.compare(password, hash),
    },
  },

  socialProviders: googleProvider,

  user: {
    additionalFields: {
      role: { type: "string", defaultValue: "customer", input: false },
      isBlocked: { type: "boolean", defaultValue: false, input: false },
      phone: { type: "string", required: false },
    },
  },

  databaseHooks: {
    user: {
      create: {
        before: async (user: Record<string, unknown>) => {
          const totalUsers = await rawDb.collection("user").countDocuments({});
          return {
            data: {
              ...user,
              role: totalUsers === 0 ? "admin" : "customer",
              isBlocked: false,
            },
          };
        },
      },
    },
  },

  hooks: {
    after: createAuthMiddleware(async (ctx) => {
      if (!ctx.path?.startsWith("/callback/") || ctx.params?.id !== "google") return;
      const session = ctx.context.newSession;
      if (!session?.user) return;

      const role = session.user.role === "admin" ? "admin" : "customer";
      const token = signToken({ id: session.user.id, email: session.user.email, role });
      const callbackUrl = new URL(`${CLIENT_ORIGIN}/dashboard/customer`);
      callbackUrl.searchParams.set("from", "google");
      callbackUrl.searchParams.set("token", token);
      callbackUrl.searchParams.set("role", role);

      const responseHeaders = ctx.context.responseHeaders;
      const cookies = responseHeaders?.getSetCookie?.() ?? [];
      if (responseHeaders && cookies.length) {
        responseHeaders.delete("set-cookie");
        cookies.forEach((cookie) =>
          responseHeaders.append("set-cookie", cookie.replace(/;\s*Partitioned\b/gi, "")),
        );
      }
      responseHeaders?.set("location", callbackUrl.toString());
    }),
  },

  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: true, maxAge: 60 * 5 },
  },
});

// ==========================================
// কাস্টম রাউট: গুগল লগইনের পর JWT টোকেন তৈরি করে Vercel-এ পাঠানোর জন্য
// ==========================================
export const authRouter = Router();

authRouter.get("/api/auth/callback/google/success", async (req, res) => {
  const { user } = req.query;
  if (!user) {
    return res.redirect("https://salonbook-eight.vercel.app/auth/sign-in?error=no_user");
  }

  try {
    const parsedUser = JSON.parse(decodeURIComponent(user as string));
    const token = signToken({
      id: parsedUser.id,
      email: parsedUser.email,
      role: parsedUser.role,
    });
    // টোকেন সহ Vercel-এর ড্যাশবোর্ডে রিডাইরেক্ট
    res.redirect(
      `https://salonbook-eight.vercel.app/auth/callback?token=${token}&role=${parsedUser.role}`
    );
  } catch (error) {
    res.redirect("https://salonbook-eight.vercel.app/auth/sign-in?error=invalid_user");
  }
});

export type AppUser = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  role: "admin" | "customer";
  isBlocked: boolean;
  phone?: string | null;
};