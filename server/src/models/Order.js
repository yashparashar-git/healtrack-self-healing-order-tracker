
const mongoose = require("mongoose");

const coordinatesSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: "",
    },
    latitude: {
      type: Number,
      default: null,
    },
    longitude: {
      type: Number,
      default: null,
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    // Order owner (logged-in customer)
    // Kept optional temporarily for legacy orders.
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    // Customer details
    customerName: {
      type: String,
      required: true,
      trim: true,
    },

    customerPhone: {
      type: String,
      required: true,
      trim: true,
      match: [/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"],
    },

    deliveryAddress: {
      type: String,
      required: true,
      trim: true,
    },

    deliveryType: {
      type: String,
      required: true,
      trim: true,
      default: "Parcel delivery",
    },

    // Pricing
    subtotal: {
      type: Number,
      default: 0,
      min: 0,
    },

    deliveryFee: {
      type: Number,
      default: 49,
      min: 0,
    },

    totalAmount: {
      type: Number,
      default: 49,
      min: 0,
    },

    distanceKm: {
      type: Number,
      default: 0,
      min: 0,
    },

    estimatedDeliveryMinutes: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Demo payment details
    paymentMethod: {
      type: String,
      enum: ["UPI", "Card", "Cash on Delivery", null],
      default: null,
    },

    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Failed"],
      default: "Pending",
    },

    paidAt: {
      type: Date,
      default: null,
    },

    // Pickup and destination
    pickupLocation: {
      type: coordinatesSchema,
      default: () => ({
        name: "Ajmer Delivery Hub",
        latitude: 26.4499,
        longitude: 74.6399,
      }),
    },

    destinationLocation: {
      type: coordinatesSchema,
      default: () => ({
        name: "",
        latitude: null,
        longitude: null,
      }),
    },

    // Current rider location
    location: {
      latitude: {
        type: Number,
        default: 26.4499,
      },
      longitude: {
        type: Number,
        default: 74.6399,
      },
      updatedAt: {
        type: Date,
        default: Date.now,
      },
    },

    // Route details
    routeCoordinates: {
      type: [[Number]],
      default: [],
    },

    routeProgress: {
      type: Number,
      default: 0,
      min: 0,
    },

    routeReliability: {
      source: {
        type: String,
        enum: ["osrm", "cache", "unknown"],
        default: "unknown",
      },
      degraded: {
        type: Boolean,
        default: false,
      },
      attempts: {
        type: Number,
        default: 0,
        min: 0,
      },
      recoveryTimeMs: {
        type: Number,
        default: 0,
        min: 0,
      },
      lastCheckedAt: {
        type: Date,
        default: null,
      },
    },

    // Order status
    status: {
      type: String,
      enum: [
        "Placed",
        "Confirmed",
        "Preparing",
        "Out for Delivery",
        "Delivered",
      ],
      default: "Placed",
    },

    // Tracking health
    tracking: {
      simulationActive: {
        type: Boolean,
        default: false,
      },
      lastSuccessfulLocationAt: {
        type: Date,
        default: null,
      },
      lastError: {
        type: String,
        default: null,
      },
      lastErrorAt: {
        type: Date,
        default: null,
      },
      consecutiveFailures: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Order", orderSchema);
