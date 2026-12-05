const express = require('express');
const Order = require('../models/Order');
const Product = require('../models/Product');
const { requireAdmin, requireNurseryOwner } = require('../middleware/auth');

const router = express.Router();
const COMMISSION_RATE = parseFloat(process.env.COMMISSION_RATE || '0.05');

router.post('/', async (req, res) => {
  try {
    const { productId, customerName, customerPhone, deliveryAddress, quantity } = req.body;
    const product = await Product.findById(productId);
    if (!product) return res.status(404).json({ message: 'Selected item not found.' });

    const qty = Math.max(1, parseInt(quantity || 1, 10));
    const totalAmount = product.price * qty;
    const platformCommission = Math.round(totalAmount * COMMISSION_RATE);
    const nurseryPayout = totalAmount - platformCommission;
    const orderCode = 'HH-' + Math.floor(100000 + Math.random() * 900000);

    const order = await Order.create({
      orderCode,
      product: product._id,
      nursery: product.nursery,
      customerName,
      customerPhone,
      deliveryAddress,
      quantity: qty,
      unitPrice: product.price,
      totalAmount,
      commissionRate: COMMISSION_RATE,
      platformCommission,
      nurseryPayout
    });
    res.status(201).json({ message: 'Order placed successfully!', order });
  } catch (err) {
    res.status(400).json({ message: 'Order failed', error: err.message });
  }
});

router.get('/my-orders', requireNurseryOwner, async (req, res) => {
  try {
    const orders = await Order.find({ nursery: req.user.id })
      .populate('product', 'name category price')
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching orders', error: err.message });
  }
});

router.patch('/my-orders/:id/status', requireNurseryOwner, async (req, res) => {
  try {
    const { status } = req.body;
    const allowed = ['Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ message: 'Invalid order status.' });
    }

    const order = await Order.findOne({ _id: req.params.id, nursery: req.user.id }).populate(
      'product',
      'name category price'
    );
    if (!order) return res.status(404).json({ message: 'Order not found for your nursery.' });

    order.status = status;
    await order.save();
    res.json({ message: `Order marked as ${status}`, order });
  } catch (err) {
    res.status(500).json({ message: 'Error updating order status', error: err.message });
  }
});

router.post('/my-orders/settle-commission', requireNurseryOwner, async (req, res) => {
  try {
    const { txnId, paymentMethod } = req.body;
    if (!txnId || !txnId.trim()) {
      return res.status(400).json({ message: 'Please enter EasyPaisa / JazzCash / Bank Transaction ID.' });
    }

    const unpaidDelivered = await Order.find({
      nursery: req.user.id,
      status: 'Delivered',
      commissionStatus: 'Unpaid'
    });

    if (unpaidDelivered.length === 0) {
      return res.status(400).json({ message: 'No unpaid delivered orders pending for commission settlement.' });
    }

    const totalDue = unpaidDelivered.reduce((sum, o) => sum + (o.platformCommission || 0), 0);

    await Order.updateMany(
      { _id: { $in: unpaidDelivered.map((o) => o._id) } },
      {
        $set: {
          commissionStatus: 'Submitted',
          commissionTxnId: txnId.trim(),
          commissionPaidMethod: paymentMethod || 'EasyPaisa / JazzCash',
          commissionSubmittedAt: new Date()
        }
      }
    );

    res.json({
      message: `Commission settlement of Rs. ${totalDue} submitted for Super Admin verification!`,
      settledCount: unpaidDelivered.length,
      totalDue
    });
  } catch (err) {
    res.status(500).json({ message: 'Error submitting commission payment', error: err.message });
  }
});

router.get('/admin/all', requireAdmin, async (req, res) => {
  try {
    const orders = await Order.find()
      .populate('product', 'name category')
      .populate('nursery', 'nurseryName ownerName phone area')
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching orders', error: err.message });
  }
});

router.patch('/admin/:id/status', requireAdmin, async (req, res) => {
  try {
    const order = await Order.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true }
    )
      .populate('product', 'name category')
      .populate('nursery', 'nurseryName ownerName phone area');
    if (!order) return res.status(404).json({ message: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ message: 'Error updating order status', error: err.message });
  }
});

router.patch('/admin/:id/commission-verify', requireAdmin, async (req, res) => {
  try {
    const { commissionStatus } = req.body;
    if (!['Paid', 'Unpaid'].includes(commissionStatus)) {
      return res.status(400).json({ message: 'Invalid commission status' });
    }
    const order = await Order.findByIdAndUpdate(
      req.params.id,
      {
        commissionStatus,
        commissionPaidAt: commissionStatus === 'Paid' ? new Date() : null
      },
      { new: true }
    )
      .populate('product', 'name category')
      .populate('nursery', 'nurseryName ownerName phone area');
    if (!order) return res.status(404).json({ message: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ message: 'Error verifying commission', error: err.message });
  }
});

module.exports = router;