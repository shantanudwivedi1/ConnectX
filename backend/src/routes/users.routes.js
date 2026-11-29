import { Router } from "express";
import {
  register,
  login,
  verify,
  logout,
  getHistory,
  addToHistory,
  requireAuth,
} from "../controllers/user.controller.js";

const router = Router();

router.post("/register", register);
router.post("/login", login);
router.get("/verify", requireAuth, verify);
router.post("/logout", requireAuth, logout);
router.get("/history", requireAuth, getHistory);
router.post("/history", requireAuth, addToHistory);

export default router;
