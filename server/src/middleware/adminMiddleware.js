
const adminMiddleware = (req, res, next) => {
  try {
    // authMiddleware must run before adminMiddleware.
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Admin access required",
      });
    }

    next();
  } catch (error) {
    console.error("Admin middleware error:", error);

    return res.status(500).json({
      success: false,
      message: "Admin authorization failed",
    });
  }
};

module.exports = adminMiddleware;
