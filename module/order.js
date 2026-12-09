const mongoose = require('mongoose');

const orderschema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    products: [{
        productId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Product',
            required: true
        },
        name: {
            type: String,
            required: true
        },
        price: {
            type: Number,
            required: true,
            min: 0
        },
        image: {
            type: String,
            default: ''
        },
        quantity: {
            type: Number,
            required: true,
            default: 1
        }
    }],
    totalPrice: {
        type: Number,
        required: true
    },
    totalAmountMinor: {
        type: Number,
        required: true,
        min: 1
    },
    currency: {
        type: String,
        required: true,
        lowercase: true,
        default: 'egp'
    },
    paymentStatus: {
        type: String,
        enum: ['creating', 'pending', 'paid', 'failed', 'expired', 'cancelled', 'refunded'],
        default: 'pending'
    },
    paymentAttempt: {
        type: Number,
        default: 1,
        min: 1
    },
    paymentAttemptStartedAt: {
        type: Date,
        default: Date.now
    },
    stripeSessionId: {
        type: String
    },
    stripeCheckoutUrl: {
        type: String,
        default: null
    },
    paymentIntentId: {
        type: String,
        default: null
    },
    paidAt: {
        type: Date,
        default: null
    },
    inventoryReleased: {
        type: Boolean,
        default: false
    },
    address: {
        type: String,
        required: true
    },
    city: {
        type: String,
        required: true
    },
    postalCode: {
        type: String,
        required: true
    },
    phone: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded', 'completed'],
        default: 'pending'
    },
    statusHistory: [{
        status: {
            type: String,
            enum: ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded', 'completed'],
            required: true
        },
        updatedAt: {
            type: Date,
            required: true,
            default: Date.now
        },
        updatedBy: {
            type: String,
            required: true,
            default: 'system'
        },
        note: {
            type: String,
            trim: true,
            maxlength: 500,
            default: ''
        }
    }]
},
{ timestamps: true, collection: 'orders' });

orderschema.index({ stripeSessionId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Order', orderschema);
