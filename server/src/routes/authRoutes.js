
const express = require("express");

const {
  register,
  login,
} = require("../controllers/authController");

const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

// Public APIs
router.post("/register", register);
router.post("/login", login);

// Protected API: Get logged-in user's profile
router.get("/me", authMiddleware, (req, res) => {
  return res.status(200).json({
    success: true,
    message: "User profile fetched successfully",
    user: req.user,
  });
});

module.exports = router;
