import { Router } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../auth";
import { findUserById } from "../middleware/auth";
import { ApiError, asyncHandler } from "../utils/http";
import { signToken } from "../utils/jwt";

export const sessionRouter = Router();

sessionRouter.post(
  "/token",
  asyncHandler(async (req, res) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    let sessionUser: {
      id: string;
      name: string;
      email: string;
      image?: string | null;
    } | null = session?.user ?? null;

    // Fallback for browsers that block cross-site session cookies (Guest/Incognito).
    if (!sessionUser && email && password) {
      try {
        const result = await auth.api.signInEmail({ body: { email, password } });
        sessionUser = result.user;
      } catch {
        throw new ApiError(401, "Invalid email or password.");
      }
    }

    if (!sessionUser) throw new ApiError(401, "Please sign in to continue.");
    const user =
      (await findUserById(sessionUser.id)) ??
      ({
        id: sessionUser.id,
        name: sessionUser.name,
        email: sessionUser.email,
        image: sessionUser.image ?? null,
        role: "customer",
        isBlocked: false,
      } as const);
    if (user.isBlocked) throw new ApiError(403, "Your account has been blocked.");
    res.json({
      success: true,
      token: signToken({ id: user.id, role: user.role, email: user.email }),
      user,
    });
  }),
);
