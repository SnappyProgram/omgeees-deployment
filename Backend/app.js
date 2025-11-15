const express = require("express");
const mysql = require("mysql");
const multer = require('multer');
const path = require('path');

// Set up multer for file uploads
const app = express();
app.use(express.json());

// Enable CORS
const cors = require('cors');
app.use(cors());

// Serve static files from the uploads directory
app.use('/uploads', express.static('public/uploads'));

// database connection with auto-reconnect handler
let db;
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 30000; // max 30 seconds between retries
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'omgees-app'
};

function handleDisconnect() {
    db = mysql.createConnection(dbConfig);

    db.connect((err) => {
        if (err) {
            console.error('[DB] Connection error:', err.message || err.code);
            reconnectAttempts++;
            // Exponential backoff with max cap: 2s, 4s, 8s, ... up to 30s
            const delay = Math.min(1000 * Math.pow(2, Math.min(reconnectAttempts - 1, 4)), MAX_RECONNECT_DELAY);
            console.log(`[DB] Retrying in ${delay}ms (attempt ${reconnectAttempts})...`);
            setTimeout(handleDisconnect, delay);
        } else {
            console.log('[DB] ✓ Connected to the database');
            reconnectAttempts = 0; // Reset on successful connection
        }
    });

    // If the connection is lost after being established, try to reconnect
    db.on('error', (err) => {
        console.error('[DB] Connection error event:', err.code || err.message);
        if (err.code === 'PROTOCOL_CONNECTION_LOST' || err.code === 'ECONNREFUSED' || err.fatal) {
            console.log('[DB] Detected fatal error, attempting reconnect...');
            reconnectAttempts++;
            const delay = Math.min(1000 * Math.pow(2, Math.min(reconnectAttempts - 1, 4)), MAX_RECONNECT_DELAY);
            setTimeout(handleDisconnect, delay);
        } else {
            console.error('[DB] Non-fatal error:', err);
            throw err;
        }
    });
}

// Initialize connection
handleDisconnect();

// Image upload configuration
const storage = multer.diskStorage({
        destination: (req, file, cb) => {
            cb(null, 'public/uploads/'); // Specify the directory to store images
        },
        filename: (req, file, cb) => {
            cb(null, Date.now() + path.extname(file.originalname)); // Unique filename
        }
    });

// Middleware to handle image uploads
const upload = multer({ storage: storage });

// Connect to the database signup and login
app.post('/signup', (req, res) => {
    const sql = "INSERT INTO users (`fullname`, `email`, `contact`, `user_created`, `user_lastlogin` , `address`, `password`, `user_type`, `status`) VALUES (?)";
    const values = [
        req.body.name,
        req.body.email,
        req.body.phone,
        req.body.user_created || new Date(),
        req.body.user_lastlogin || new Date(),
        req.body.address,
        req.body.password,
        req.body.user_type || 'customer',
        req.body.status || 'active'
    ];
    db.query(sql, [values], (err, data) => {
        if (err) {
            return res.json("Error");
        }
        return res.json(data);
    });
});

// Login endpoint
app.post('/login', (req, res) => {
    const sql = "SELECT * FROM users WHERE `email` = ? AND `password` = ?";
    db.query(sql, [req.body.email, req.body.password], (err, data) => {
        if (err) {
            console.error('Login query error:', err);
            return res.json({ status: "Error", error: err.message });
        }
        if (data.length > 0) {
            const user = data[0];
            
            
            const updateSql = "UPDATE users SET user_lastlogin = NOW() WHERE user_id = ?";
            db.query(updateSql, [user.user_id], (err) => {
                if (err) console.error('Last login update error:', err);
            });
            
            return res.json({
                status: "Success",
                user_type: user.user_type,
                user: {
                    id: user.user_id,           
                    user_id: user.user_id,      
                    fullname: user.fullname,    
                    name: user.fullname,        
                    email: user.email,
                    contact: user.contact,
                    phone: user.contact,        
                    address: user.address,
                    user_type: user.user_type
                }
            });
        } else {
            return res.json({ status: "User not found" });
        }
    });
});

// Fetch all users
app.get('/users', (req, res) => {
  const sql = "SELECT * FROM users";
  db.query(sql, (err, data) => {
    if (err) {
      return res.status(500).json({ error: "Error fetching users" });
    }
    return res.json(data);
  });
});


// Online order endpoint
app.post('/online-order', upload.single('paymentProof'), (req, res) => {
    console.log('=== NEW ORDER REQUEST ===');
    
    let order;
    try {
        if (!req.body.orderData) {
            return res.status(400).json({ error: "Missing order data" });
        }
        order = JSON.parse(req.body.orderData);
    } catch (e) {
        console.error('Parse error:', e.message);
        return res.status(400).json({ error: "Invalid order format" });
    }

    let items = order.items;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "No items in order" });
    }

    const paymentProofPath = req.file ? `/uploads/${req.file.filename}` : null;

    db.beginTransaction((err) => {
        if (err) {
            console.error('Transaction error:', err.message);
            return res.status(500).json({ error: "Transaction failed" });
        }

        const orderNumber = `ORD-${Date.now()}`;

        const customer = order.customer || {};
        const customerName = (customer.name || 'Guest').trim();
        const customerEmail = (customer.email || '').trim() || null;
        const customerPhone = (customer.contact || '').trim() || null;
        const customerAddress = (customer.address || '').trim() || null;

        const orderSql = `
            INSERT INTO orders (
                order_number, order_type, user_id, 
                customer_name, customer_email, customer_phone, customer_address,
                subtotal, shipping_fee, total, 
                status, payment_method, payment_status, payment_proof, payment_reference,
                shipping_method, order_notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        const shipping = order.shipping || {};
        const payment = order.payment || {};
        const subtotal = order.total - (shipping.fee || 0);
        
        const orderValues = [
            orderNumber,
            order.type || 'online',
            order.userId || null,                 // ✅ Make sure userId is being passed
            customerName,
            customerEmail,
            customerPhone,
            customerAddress,
            subtotal,
            shipping.fee || 0,
            order.total,
            order.status || 'pending',
            payment.method || 'cash',
            payment.method === 'cash' ? 'unpaid' : 'paid',
            paymentProofPath,
            payment.referenceNumber || null,
            shipping.method || null,
            order.notes || null
        ];
        
        console.log('📝 Storing order with user_id:', order.userId); // Debug log

        db.query(orderSql, orderValues, (err, orderResult) => {
            if (err) {
                return db.rollback(() => {
                    console.error('Insert error:', err.message);
                    res.status(500).json({ error: "Failed to create order" });
                });
            }

            const orderId = orderResult.insertId;

            const orderItemSql = `
                INSERT INTO order_items (
                    order_id, product_id, product_name, product_variant,
                    price, quantity, subtotal
                ) VALUES ?
            `;

            // ✅ CHANGED: Now uses item.name which contains the full name with variant
            const itemValues = items.map(item => [
                orderId,
                item.id,
                item.name,  // ✅ This now has the full name including variant info
                item.selectedVariant ? JSON.stringify(item.selectedVariant) : null,  // Store full variant object as JSON
                item.price,
                item.quantity,
                item.price * item.quantity
            ]);

            console.log('📦 Inserting items:', itemValues); // Debug log

            db.query(orderItemSql, [itemValues], (err) => {
                if (err) {
                    return db.rollback(() => {
                        console.error('Items error:', err.message);
                        res.status(500).json({ error: "Failed to add items" });
                    });
                }

                let updateCount = 0;
                let hasError = false;

                items.forEach(item => {
                    const updateSql = `
                        UPDATE product 
                        SET 
                            product_totalstock = product_totalstock - ?, 
                            product_totalsold = product_totalsold + ?
                        WHERE product_id = ?
                    `;

                    db.query(updateSql, [item.quantity, item.quantity, item.id], (err) => {
                        if (hasError) return;
                        
                        if (err) {
                            hasError = true;
                            return db.rollback(() => {
                                console.error('Stock error:', err.message);
                                res.status(500).json({ error: "Stock update failed" });
                            });
                        }

                        updateCount++;

                        if (updateCount === items.length && !hasError) {
                            const activitySql = `
                                INSERT INTO activity (activity, user, type, timestamp, details) 
                                VALUES (?, ?, ?, NOW(), ?)
                            `;

                            db.query(activitySql, [
                                'Created Order',
                                customerEmail || customerName,
                                'order',
                                `Order: ${orderNumber}, Total: ₱${order.total}`
                            ], (err) => {
                                if (err) console.error('Activity log error:', err.message);

                                db.commit((err) => {
                                    if (err) {
                                        return db.rollback(() => {
                                            console.error('Commit error:', err.message);
                                            res.status(500).json({ error: "Commit failed" });
                                        });
                                    }

                                    console.log('✅ ORDER COMPLETE:', orderNumber);
                                    
                                    return res.json({ 
                                        success: true,
                                        orderId: orderNumber,
                                        orderNumber: orderNumber,
                                        orderType: order.type || 'online',
                                        customer: {
                                            name: customerName,
                                            username: customerName,
                                            email: customerEmail,
                                            phone: customerPhone,
                                            address: customerAddress
                                        },
                                        items: items,
                                        total: order.total,
                                        status: order.status || 'pending',
                                        timestamp: new Date().toISOString(),
                                        date: new Date().toISOString(),
                                        payment: {
                                            method: payment.method,
                                            status: payment.method === 'cash' ? 'unpaid' : 'paid'
                                        },
                                        shipping: shipping,
                                        notes: order.notes,
                                        paymentProof: paymentProofPath
                                    });
                                });
                            });
                        }
                    });
                });
            });
        });
    });
});

// Add order endpoint (used by POS system) this is the counterpart of online-order endpoint
app.post('/add-order', (req, res) => {
    const order = req.body;
    
    console.log('=== IN-STORE ORDER REQUEST ===');
    console.log('Order data:', order);
    
    // Validate required fields
    if (!order.items || !Array.isArray(order.items) || order.items.length === 0) {
        return res.status(400).json({ error: "No items in order" });
    }
    
    db.beginTransaction((err) => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ error: "Transaction failed" });
        }
        
        const orderNumber = order.orderId || `ORD-${Date.now()}`;
        const cashierName = order.cashierName || 'Cashier';
        
        // Calculate subtotal (total without any fees)
        const subtotal = order.items.reduce((sum, item) => 
            sum + (parseFloat(item.price) * parseInt(item.quantity)), 0
        );
        
        // Insert into orders table with correct schema
        const orderSql = `
            INSERT INTO orders (
                order_number, order_type, user_id,
                customer_name, customer_email, customer_phone, customer_address,
                subtotal, shipping_fee, total,
                status, payment_method, payment_status,
                shipping_method, order_notes, cashier_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;
        
        const orderValues = [
            orderNumber,
            'in-store',                           // order_type
            null,                                 // user_id (in-store orders typically don't have user_id)
            cashierName,                          // customer_name (using cashier name for in-store)
            null,                                 // customer_email
            null,                                 // customer_phone
            null,                                 // customer_address
            subtotal,                             // subtotal
            0,                                    // shipping_fee (no shipping for in-store)
            order.total || subtotal,              // total
            order.status || 'completed',          // status (in-store orders are usually completed immediately)
            order.paymentMethod || 'cash',        // payment_method
            'paid',                               // payment_status (in-store is paid immediately)
            null,                                 // shipping_method
            order.notes || null,                  // order_notes
            cashierName                           // cashier_name
        ];
        
        db.query(orderSql, orderValues, (err, orderResult) => {
            if (err) {
                return db.rollback(() => {
                    console.error('Order insert error:', err);
                    res.status(500).json({ error: "Failed to create order", details: err.message });
                });
            }
            
            const orderId = orderResult.insertId;
            console.log('✅ Order created with ID:', orderId);
            
            // Insert order items
            const orderItemSql = `
                INSERT INTO order_items (
                    order_id, product_id, product_name, product_variant,
                    price, quantity, subtotal
                ) VALUES ?
            `;
            
            const itemValues = order.items.map(item => [
                orderId,
                item.id || item.product_id,
                item.name || item.product_name,
                item.variant ? JSON.stringify(item.variant) : null,
                item.price,
                item.quantity,
                item.price * item.quantity
            ]);
            
            db.query(orderItemSql, [itemValues], (err) => {
                if (err) {
                    return db.rollback(() => {
                        console.error('Order items insert error:', err);
                        res.status(500).json({ error: "Failed to add order items", details: err.message });
                    });
                }
                
                console.log('✅ Order items added');
                
                // Update product stock and sold quantities
                let updateCount = 0;
                let hasError = false;
                
                order.items.forEach(item => {
                    const productId = item.id || item.product_id;
                    const quantity = item.quantity;
                    
                    const updateSql = `
                        UPDATE product 
                        SET 
                            product_totalstock = product_totalstock - ?,
                            product_totalsold = product_totalsold + ?
                        WHERE product_id = ?
                    `;
                    
                    db.query(updateSql, [quantity, quantity, productId], (err) => {
                        if (hasError) return;
                        
                        if (err) {
                            hasError = true;
                            return db.rollback(() => {
                                console.error('Stock update error:', err);
                                res.status(500).json({ error: "Stock update failed", details: err.message });
                            });
                        }
                        
                        updateCount++;
                        
                        // When all items are processed, commit the transaction
                        if (updateCount === order.items.length && !hasError) {
                            // Log activity
                            const activitySql = `
                                INSERT INTO activity (activity, user, type, timestamp, details)
                                VALUES (?, ?, ?, NOW(), ?)
                            `;
                            
                            db.query(activitySql, [
                                'Created In-Store Order',
                                cashierName,
                                'order',
                                `Order: ${orderNumber}, Total: ₱${order.total || subtotal}`
                            ], (err) => {
                                if (err) console.error('Activity log error:', err);
                                
                                db.commit((err) => {
                                    if (err) {
                                        return db.rollback(() => {
                                            console.error('Commit error:', err);
                                            res.status(500).json({ error: "Commit failed", details: err.message });
                                        });
                                    }
                                    
                                    console.log('✅ IN-STORE ORDER COMPLETE:', orderNumber);
                                    
                                    // Return success with order details
                                    res.json({
                                        success: true,
                                        orderId: orderNumber,
                                        orderNumber: orderNumber,
                                        message: 'Order created successfully'
                                    });
                                });
                            });
                        }
                    });
                });
            });
        });
    });
});

//Managing In-store and Online Orders
app.get('/manage-orders', (req, res) => {
    const { email } = req.query; 
    
    let sql = `
        SELECT 
            o.*,
            u.fullname as user_fullname,
            u.email as user_email,
            COUNT(DISTINCT oi.order_item_id) as unique_items,
            SUM(oi.quantity) as total_quantity,
            GROUP_CONCAT(
                CONCAT(
                    '{"product_name":"', REPLACE(oi.product_name, '"', '\\\\"'), '",',
                    '"quantity":', oi.quantity, ',',
                    '"price":', oi.price, ',',
                    '"subtotal":', oi.subtotal, '}'
                ) SEPARATOR ','
            ) as items_json
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.user_id
        LEFT JOIN order_items oi ON o.order_id = oi.order_id
    `;
    
    // Add WHERE clause if email is provided
    if (email) {
        sql += ` WHERE (o.customer_email = ? OR o.user_id = (SELECT user_id FROM users WHERE email = ?))`;
    }
    
    sql += `
        GROUP BY o.order_id
        ORDER BY o.created_at DESC
    `;

    const queryParams = email ? [email, email] : [];
    
    console.log('🔍 SQL Query:', sql);
    console.log('📝 Query Params:', queryParams);

    db.query(sql, queryParams, (err, data) => {
        if (err) {
            console.error('Fetch orders error:', err);
            return res.status(500).json({ error: "Error fetching orders" });
        }

        console.log(`📊 Found ${data.length} orders in database`);

        
        const formattedOrders = data.map(order => {
            const formatted = {
                orderId: order.order_number,
                order_id: order.order_id,
                orderType: order.order_type,
                type: order.order_type,
                customer: {
                    name: order.customer_name,
                    username: order.customer_name,
                    email: order.customer_email,
                    phone: order.customer_phone,
                    address: order.customer_address
                },
                items: order.items_json ? JSON.parse(`[${order.items_json}]`) : [],
                uniqueItemCount: order.unique_items || 0,
                totalQuantity: order.total_quantity || 0,
                total: parseFloat(order.total),
                status: order.status,
                payment: {
                    method: order.payment_method,
                    status: order.payment_status,
                    referenceNumber: order.payment_reference 
                },
                paymentProof: order.payment_proof,
                paymentProofData: order.payment_proof,
                timestamp: order.created_at,
                date: order.created_at,
                shipping: {
                    method: order.shipping_method,
                    fee: parseFloat(order.shipping_fee || 0)
                },
                notes: order.order_notes,
                cashierName: order.cashier_name
            };
            
            console.log(`📦 Order ${formatted.orderId}: email=${formatted.customer.email}, type=${formatted.type}`);
            
            return formatted;
        });

        console.log(`✅ Returning ${formattedOrders.length} formatted orders`);
        res.json(formattedOrders);
    });
});

// Single Order endpoint
app.get('/order/:orderId', (req, res) => {
    const { orderId } = req.params;

    const sql = `
        SELECT 
            o.*,
            u.fullname, u.email as user_email, u.contact,
            oi.order_item_id, oi.product_id, oi.product_name, 
            oi.product_variant, oi.quantity, oi.price, oi.subtotal,
            p.product_image, p.product_totalstock
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.user_id
        LEFT JOIN order_items oi ON o.order_id = oi.order_id
        LEFT JOIN product p ON oi.product_id = p.product_id
        WHERE o.order_id = ? OR o.order_number = ?
    `;

    db.query(sql, [orderId, orderId], (err, data) => {
        if (err) {
            console.error('Fetch order error:', err);
            return res.status(500).json({ error: "Error fetching order" });
        }

        if (data.length === 0) {
            return res.status(404).json({ error: "Order not found" });
        }

        // Group items
        const order = data[0];
        const items = data.map(row => ({
            itemId: row.order_item_id,
            productId: row.product_id,
            name: row.product_name,
            variant: row.product_variant,
            quantity: row.quantity,
            price: row.price,
            subtotal: row.subtotal,
            image: row.product_image
        }));

        res.json({
            orderId: order.order_number,
            orderType: order.order_type,
            customer: {
                name: order.customer_name,
                email: order.customer_email,
                phone: order.customer_phone,
                address: order.customer_address
            },
            items,
            total: parseFloat(order.total),
            status: order.status,
            createdAt: order.created_at
        });
    });
});

app.get('/customer/:userId/orders', (req, res) => {
    const { userId } = req.params;
    
    console.log('📧 Fetching orders for user ID:', userId);

    const sql = `
        SELECT 
            o.order_id,
            o.order_number,
            o.order_type,
            o.customer_name,
            o.customer_email,
            o.customer_phone,
            o.customer_address,
            o.subtotal,
            o.shipping_fee,
            o.total,
            o.status,
            o.payment_method,
            o.payment_status,
            o.payment_proof,
            o.shipping_method,
            o.order_notes,
            o.created_at,
            GROUP_CONCAT(
                CONCAT(
                    '{"product_id":', oi.product_id, ',',
                    '"product_name":"', REPLACE(oi.product_name, '"', '\\\\"'), '",',
                    '"price":', oi.price, ',',
                    '"quantity":', oi.quantity, ',',
                    '"subtotal":', oi.subtotal, '}'
                ) SEPARATOR ','
            ) as items_json,
            COUNT(DISTINCT oi.order_item_id) as item_count,
            SUM(oi.quantity) as total_quantity
        FROM orders o
        LEFT JOIN order_items oi ON o.order_id = oi.order_id
        WHERE o.user_id = ? AND o.order_type = 'online'
        GROUP BY o.order_id
        ORDER BY o.created_at DESC
    `;

    db.query(sql, [userId], (err, data) => {
        if (err) {
            console.error('Fetch customer orders error:', err);
            return res.status(500).json({ error: "Error fetching orders" });
        }
        
        console.log(`📊 Found ${data.length} orders for user ${userId}`);
        
        // Format the response to match TrackOrder expectations
        const formattedOrders = data.map(order => {
            console.log(`🔍 Order ${order.order_number} - Status from DB: "${order.status}"`);
            
            return {
                orderId: order.order_number,
                order_id: order.order_id,
                orderType: order.order_type,
                type: order.order_type,
                customer: {
                    name: order.customer_name,
                    username: order.customer_name,
                    email: order.customer_email,
                    phone: order.customer_phone,
                    address: order.customer_address
                },
                items: order.items_json ? JSON.parse(`[${order.items_json}]`) : [],
                itemCount: order.item_count || 0,
                totalQuantity: order.total_quantity || 0,
                total: parseFloat(order.total),
                subtotal: parseFloat(order.subtotal),
                status: order.status,  // ✅ This is the ACTUAL status from database
                payment: {
                    method: order.payment_method,
                    status: order.payment_status,
                    referenceNumber: order.payment_reference
                },
                paymentProof: order.payment_proof,
                timestamp: order.created_at,
                date: order.created_at,
                shipping: {
                    method: order.shipping_method,
                    fee: parseFloat(order.shipping_fee || 0),
                    name: order.shipping_method === 'pickup' ? 'Store Pickup' : 'Customer Arranged Delivery'
                },
                notes: order.order_notes
            };
        });
        
        console.log('✅ Formatted orders with statuses:', formattedOrders.map(o => ({id: o.orderId, status: o.status})));
        
        res.json(formattedOrders);
    });
});

// Update order status endpoint
app.put('/order/:orderId/status', (req, res) => {
    const { orderId } = req.params;
    const { status } = req.body;

    console.log('🔄 Updating order status:');
    console.log('   Order ID:', orderId);
    console.log('   New Status:', status);

    
    const checkSql = `
        SELECT order_id, order_number, status as current_status
        FROM orders 
        WHERE order_id = ? OR order_number = ?
    `;

    db.query(checkSql, [orderId, orderId], (err, checkResult) => {
        if (err) {
            console.error('❌ Check order error:', err);
            return res.status(500).json({ error: "Failed to check order", details: err.message });
        }

        if (checkResult.length === 0) {
            console.error('❌ Order not found:', orderId);
            return res.status(404).json({ error: "Order not found" });
        }

        console.log('✅ Order found:', checkResult[0]);
        console.log('   Current status:', checkResult[0].current_status);

        
        const updateSql = `
            UPDATE orders 
            SET status = ?
            WHERE order_id = ? OR order_number = ?
        `;

        db.query(updateSql, [status, orderId, orderId], (err, result) => {
            if (err) {
                console.error('❌ Update status error:', err);
                return res.status(500).json({ error: "Failed to update order status", details: err.message });
            }

            console.log('✅ Update result:', result);
            console.log('   Affected rows:', result.affectedRows);

            // Verify the update by fetching the order again
            db.query(checkSql, [orderId, orderId], (err, verifyResult) => {
                if (err) {
                    console.error('⚠️ Verify error:', err);
                } else {
                    console.log('✅ Verified new status:', verifyResult[0]?.status);
                }

                // Log activity
                const activitySql = `
                    INSERT INTO activity (activity, user, type, timestamp, details)
                    VALUES (?, ?, ?, NOW(), ?)
                `;

                db.query(activitySql, [
                    'Updated Order Status',
                    'admin',
                    'order',
                    `Order: ${orderId}, Status changed to: ${status}`
                ], (err) => {
                    if (err) console.error('⚠️ Activity log error:', err);

                    res.json({ 
                        success: true, 
                        status: status,
                        affectedRows: result.affectedRows,
                        orderId: orderId,
                        message: `Order status updated to ${status}`
                    });
                });
            });
        });
    });
});


// Inventory endpoints
app.get('/inventory', (req, res) => {
    const sql = "SELECT * FROM product";
    db.query(sql, (err, data) => {
        if (err) {
            return res.status(500).json({ error: "Error fetching inventory" });
        }
        return res.json(data);
    });
});


// Add product endpoint with image upload
app.post('/add-product', upload.single('product_image'), (req, res) => {
    // Get product data from the form fields
    const {
        base_product_id,
        product_name,
        product_category,
        product_variant,
        product_totalstock,
        product_totalsold,
        product_description,
        product_supplier,
        product_price,
        product_status,
        last_restocked
    } = req.body;

    // Get image path if uploaded
    const product_image = req.file ? `/uploads/${req.file.filename}` : null;

    const sql = "INSERT INTO product (`base_product_id`, `product_name`, `product_category`, `product_variant`, `product_totalstock`, `product_totalsold`, `product_description`, `product_supplier`, `product_price`, `product_status`, `last_restocked`, `product_image`) VALUES (?)";
    const values = [
        base_product_id,
        product_name,
        product_category,
        product_variant,
        product_totalstock,
        product_totalsold,
        product_description,
        product_supplier,
        product_price,
        product_status,
        last_restocked || null,
        product_image
    ];
    db.query(sql, [values], (err, data) => {
        if(err) {
            return res.json("Error");
        }
        return res.json(data);
    });
});

// Restock product endpoint
app.post('/re-stock', (req, res) => {
    const { product_id, new_stock } = req.body;
    const sql = "UPDATE product SET product_totalstock = ? WHERE product_id = ?";
    db.query(sql, [new_stock, product_id], (err, data) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: "Failed to update stock" });
        }
        return res.json({ success: true });
    });
});

// Update product endpoint
app.post('/update-product', (req, res) => {
    
    const { product_id, updated_data } = req.body;
    console.log('Received update:', product_id, updated_data);
    const sql = "UPDATE product SET product_name = ?, product_category = ?, product_variant = ?, product_totalstock = ?, product_price = ?, product_description = ?, product_supplier = ?, product_totalsold = ? WHERE product_id = ?";
    db.query(sql, values, (err, data) => {
  if (err) {
    console.error('SQL error:', err); // <-- Add this
    return res.status(500).json({ error: "Failed to update product" });
  }
  return res.json({ success: true });
});
});

// Archive product(s) endpoint
app.put('/archive-product/:productId', (req, res) => {
    const { productId } = req.params;
    const { archiveAll, baseProductId } = req.body;
    
    let sql, params;
    
    if (archiveAll && baseProductId) {
        // Archive all variants of a product
        sql = `
            UPDATE product 
            SET product_status = 'inactive'
            WHERE base_product_id = ?
        `;
        params = [baseProductId];
    } else {
        // Archive single product
        sql = `
            UPDATE product 
            SET product_status = 'inactive'
            WHERE product_id = ?
        `;
        params = [productId];
    }
    
    db.query(sql, params, (err, result) => {
        if (err) {
            console.error('Archive error:', err);
            return res.status(500).json({ error: "Failed to archive product" });
        }
        
        // Log activity
        const activitySql = `
            INSERT INTO activity (activity, user, type, timestamp, details)
            VALUES (?, ?, ?, NOW(), ?)
        `;
        
        db.query(activitySql, [
            'Archived Product',
            'inventory-staff',
            'inventory',
            `Product ID: ${productId}${archiveAll ? ' (All variants)' : ''}`
        ], (err) => {
            if (err) console.error('Activity log error:', err);
            res.json({ success: true, affectedRows: result.affectedRows });
        });
    });
});

// Restore product(s) endpoint
app.put('/restore-product/:productId', (req, res) => {
    const { productId } = req.params;
    const { restoreAll, baseProductId } = req.body;
    
    let sql, params;
    
    if (restoreAll && baseProductId) {
        // Restore all variants of a product
        sql = `
            UPDATE product 
            SET product_status = 'active'
            WHERE base_product_id = ?
        `;
        params = [baseProductId];
    } else {
        // Restore single product
        sql = `
            UPDATE product 
            SET product_status = 'active'
            WHERE product_id = ?
        `;
        params = [productId];
    }
    
    db.query(sql, params, (err, result) => {
        if (err) {
            console.error('Restore error:', err);
            return res.status(500).json({ error: "Failed to restore product" });
        }
        
        // Log activity
        const activitySql = `
            INSERT INTO activity (activity, user, type, timestamp, details)
            VALUES (?, ?, ?, NOW(), ?)
        `;
        
        db.query(activitySql, [
            'Restored Product',
            'inventory-staff',
            'inventory',
            `Product ID: ${productId}${restoreAll ? ' (All variants)' : ''}`
        ], (err) => {
            if (err) console.error('Activity log error:', err);
            res.json({ success: true, affectedRows: result.affectedRows });
        });
    });
});
// Update stock endpoint
app.post('/update-stock', (req, res) => {
    const { product_id, updated_data } = req.body;
    console.log('Received update:', product_id, updated_data);
    const sql = "UPDATE product SET product_name = ?, product_category = ?, product_variant = ?, product_totalstock = ?, product_price = ?, product_description = ?, product_supplier = ?, product_totalsold = ? WHERE product_id = ?";
    const values = [
        updated_data.product_name,
        updated_data.product_category,
        updated_data.product_variant,
        updated_data.product_totalstock,
        updated_data.product_price,
        updated_data.product_description,
        updated_data.product_supplier,
        updated_data.product_totalsold,
        product_id
    ];
    db.query(sql, values, (err, data) => {
        if (err) {
              console.error('Order insert error:', err); // <-- Make sure this logs

            console.error('SQL error:', err);
            return res.status(500).json({ error: "Failed to update product" });
        }
        return res.json({ success: true });
    });
});
//Admin endpoints start here
// Reports endpoint
app.get('/reports', (req, res) => {
    const sql = `
        SELECT 
            o.order_id,
            o.order_number,
            o.order_type,
            o.customer_name,
            o.total,
            o.status,
            o.created_at as date,
            o.payment_method,
            oi.order_item_id,
            oi.product_id,
            oi.product_name,
            oi.product_variant,
            oi.quantity,
            oi.price,
            oi.subtotal
        FROM orders o
        INNER JOIN order_items oi ON o.order_id = oi.order_id
        WHERE o.status = 'completed'
        ORDER BY o.created_at DESC
    `;
    
    db.query(sql, (err, data) => {
        if (err) {
            console.error('Reports fetch error:', err);
            return res.status(500).json({ error: "Error fetching reports" });
        }
        
        // Group items by order
        const ordersMap = {};
        
        data.forEach(row => {
            const orderId = row.order_id;
            
            if (!ordersMap[orderId]) {
                ordersMap[orderId] = {
                    order_id: row.order_id,
                    order_number: row.order_number,
                    order_type: row.order_type,
                    type: row.order_type,
                    customer: {
                        name: row.customer_name
                    },
                    total: parseFloat(row.total),
                    status: row.status,
                    date: row.date,
                    timestamp: row.date,
                    payment: {
                        method: row.payment_method
                    },
                    items: []
                };
            }
            
            // Add item to order
            ordersMap[orderId].items.push({
                id: row.product_id,
                product_id: row.product_id,
                name: row.product_name,
                product_name: row.product_name,
                selectedVariant: row.product_variant ? JSON.parse(row.product_variant) : null,
                quantity: row.quantity,
                price: parseFloat(row.price),
                subtotal: parseFloat(row.subtotal)
            });
        });
        
        // Convert map to array
        const orders = Object.values(ordersMap);
        
        console.log(`✅ Fetched ${orders.length} completed orders with items`);
        
        return res.json(orders);
    });
});
// Add a new user (used by admin)
app.post('/add-users', (req, res) => {
  const sql = "INSERT INTO users (`fullname`, `email`, `contact`, `address`, `password`, `user_type`, `status`, `user_created`) VALUES (?)";
  const values = [
    req.body.fullname,
    req.body.email,
    req.body.contact,
    req.body.address,
    req.body.password,
    req.body.user_type || 'customer',
    req.body.status || 'active',
    new Date() // Add creation date
  ];
  db.query(sql, [values], (err, data) => {
    if (err) {
      return res.status(500).json({ error: "Error adding user" });
    }
    // Return mapped user data
    res.json({ 
      id: data.insertId,
      name: req.body.fullname,
      email: req.body.email,
      phone: req.body.contact,
      address: req.body.address,
      type: req.body.user_type || 'customer',
      status: req.body.status || 'active',
      createdDate: new Date(),
      lastLogin: null
    });
  });
});

app.post('/activity-log', (req, res) => {
    const sql = "INSERT INTO activity (`activity`, `user`, `type`, `timestamp`, `details`) VALUES (?)";
    const values = [
        req.body.activity,
        req.body.user,
        req.body.type,
        req.body.timestamp || new Date(),
        req.body.details || null
    ];
    db.query(sql, [values], (err, data) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: "Failed to log activity" });
        }
        return res.json({ success: true });
    });
});

app.get('/activity', (req, res) => {
    const sql = "SELECT * FROM activity ORDER BY timestamp DESC";
    db.query(sql, (err, data) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: "Failed to fetch activity logs" });
        }
        return res.json(data);
    });
});


/* Fetch products by category
app.get('/ingredients', (req, res) => {
    const sql = "SELECT * FROM product WHERE product_category = 'ingredients'";
    db.query(sql, (err, data) => {
        if (err) {
            return res.status(500).json({ error: "Error fetching ingredients" });
        }
        return res.json(data);
    });
});

app.get('/tools', (req, res) => {
    const sql = "SELECT * FROM product WHERE product_category = 'tools'";
    db.query(sql, (err, data) => {
        if (err) {
            return res.status(500).json({ error: "Error fetching tools" });
        }
        return res.json(data);
    });
});

app.get('/packaging', (req, res) => {
    const sql = "SELECT * FROM product WHERE product_category = 'packaging'";
    db.query(sql, (err, data) => {
        if (err) {
            return res.status(500).json({ error: "Error fetching packaging" });
        }
        return res.json(data);
    });
});*/


// Basic route
app.get("/", (req, res) => {
    res.send("<h1>Backend API</h1>")
})

// Healthcheck route (useful for Render and readiness checks)
app.get('/health', (req, res) => {
    // Check if DB connection exists and is active
    if (!db) {
        return res.status(503).json({ status: 'unavailable', reason: 'DB connection not initialized' });
    }
    
    // Verify actual DB connectivity with a simple query
    db.query('SELECT 1', (err) => {
        if (err) {
            console.error('[HEALTH] DB check failed:', err.code);
            return res.status(503).json({ status: 'unavailable', reason: 'Database unreachable' });
        }
        res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
    });
});

// Start the server (use PORT from environment when available)
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`Server started on port ${PORT}`);
});

// Export app for testing or serverless adaptors
module.exports = app;