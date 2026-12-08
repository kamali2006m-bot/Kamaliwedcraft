require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const projectFolder = path.join(__dirname, "..");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const multer = require("multer");
const crypto = require("crypto");

const app = express();
app.use(cors({
    origin: [
        "http://127.0.0.1:5500",
        "http://localhost:5500"
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    credentials: true
}));
const PORT = process.env.PORT || 3000;
console.log("SESSION_SECRET loaded:", !!process.env.SESSION_SECRET);
const productsFile = path.join(__dirname, "products.json");
const uploadFolder = path.join(__dirname, "uploads");

if (!fs.existsSync(uploadFolder)) {
    fs.mkdirSync(uploadFolder, { recursive: true });
}

app.use("/uploads", express.static(uploadFolder));

const storage = multer.diskStorage({
    destination: (req, file, callback) => {
        callback(null, uploadFolder);
    },
    filename: (req, file, callback) => {
        const ext = path.extname(file.originalname).toLowerCase();
        callback(null, crypto.randomUUID() + ext);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowed = ["image/jpeg", "image/png", "image/webp"];

        if (allowed.includes(file.mimetype)) {
            callback(null, true);
        } else {
            callback(new Error("JPG, PNG or WEBP images only."));
        }
    }
});

function getProducts() {
    if (!fs.existsSync(productsFile)) {
        fs.writeFileSync(productsFile, "[]");
    }

    return JSON.parse(fs.readFileSync(productsFile, "utf8"));
}

function saveProducts(products) {
    fs.writeFileSync(productsFile, JSON.stringify(products, null, 2));
}
// Public API - customer page can view products without admin login
app.get("/api/products", (req, res) => {
try {
res.json(getProducts());
} catch (error) {
console.error("Error loading products:", error);
res.status(500).json({ message: "Unable to load products" });
}
});


app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
    session({
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            sameSite: "lax",
            secure: false,
            maxAge: 30 * 60 * 1000
        }
    })
);

// Temporary admin credentials from .env
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// Home route
app.get("/", (req, res) => {
    res.sendFile(path.join(projectFolder, "index.html"));
});
app.get("/admin.html", (req, res) => {
    res.sendFile(
        path.join(__dirname, "..", "admin.html"),
        (err) => {
            if (err) {
                console.error("Admin page error:", err);
                if (!res.headersSent) {
                    res.status(err.statusCode || 500).send("Cannot open admin.html");
                }
            }
        }
    );
});
app.get("/admin", (req, res) => {
    res.sendFile(path.join(projectFolder, "admin.html"));
});
app.get("/dashboard.html", (req, res) => {
    res.sendFile(path.join(projectFolder, "dashboard.html"));
});

app.get("/index.html", (req, res) => {
    res.sendFile(path.join(projectFolder, "index.html"));
});

app.use("/images", express.static(path.join(projectFolder, "images")));

// Admin login
app.post("/api/admin/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (
            !username ||
            !password ||
            !ADMIN_USERNAME ||
            !ADMIN_PASSWORD ||
            !process.env.SESSION_SECRET
        ) {
            return res.status(400).json({
                success: false,
                message: "Please check the login details and server settings."
            });
        }

        const usernameMatch = username === ADMIN_USERNAME;

        // Compare password with the configured password.
        // This can later be upgraded to a stored password hash.
        const passwordMatch = await bcrypt.compare(
            password,
            await bcrypt.hash(ADMIN_PASSWORD, 10)
        );

        if (!usernameMatch || !passwordMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password."
            });
        }

        req.session.isAdmin = true;

        return res.json({
            success: true,
            message: "Login successful!"
        });
    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            success: false,
            message: "Server error. Please try again."
        });
    }
});

// Check whether admin is logged in
app.get("/api/admin/check", (req, res) => {
    res.json({
        loggedIn: req.session.isAdmin === true
    });
});

// Admin logout
app.post("/api/admin/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                success: false,
                message: "Unable to log out."
            });
        }

        res.clearCookie("connect.sid");

        res.json({
            success: true,
            message: "Logged out successfully."
        });
    });
});
 
// Delete a product
app.delete("/api/admin/products/:id", (req, res) => {
    if (!req.session || !req.session.isAdmin) {
        return res.status(401).json({
            message: "Please login first"
        });
    }

    const products = getProducts();
    const productId = Number(req.params.id);
    const updatedProducts = products.filter(
        product => product.id !== productId
    );

    if (updatedProducts.length === products.length) {
        return res.status(404).json({
            message: "Product not found"
        });
    }

    saveProducts(updatedProducts);

    res.json({
        message: "Product deleted successfully!"
    });
});

app.put("/api/admin/products/:id", (req, res) => {
    if (!req.session || !req.session.isAdmin) {
        return res.status(401).json({ message: "Please login first" });
    }

    const products = getProducts();
    const productId = Number(req.params.id);

    const product = products.find(item => item.id === productId);

    if (!product) {
        return res.status(404).json({ message: "Product not found" });
    }

    const { name, price, image, description } = req.body;

    if (!name || !price || Number(price) <= 0) {
        return res.status(400).json({
            message: "Enter a valid product name and price"
        });
    }

    product.name = name.trim();
    product.price = Number(price);
    product.image = image || "";
    product.description = description || "";

    saveProducts(products);

    res.json({
        message: "Product updated successfully!",
        product
    });
});



app.get("/api/admin/products", (req, res) => {
if (!req.session.isAdmin) {
return res.status(401).json({
message: "Please login first"
});
}

res.json(getProducts());


});

app.post("/api/admin/products", (req, res) => {
if (!req.session.isAdmin) {
return res.status(401).json({
message: "Please login first"
});
}


const { name, price, image, description } = req.body;

if (!name || !price || Number(price) <= 0) {
    return res.status(400).json({
        message: "Enter a valid product name and price"
    });
}

const products = getProducts();

const newProduct = {
    id: Date.now(),
    name: name.trim(),
    price: Number(price),
    image: image || "",
    description: description || ""
};

products.push(newProduct);
saveProducts(products);

res.status(201).json({
    message: "Product added successfully!",
    product: newProduct
});


});
app.post("/api/admin/upload", (req, res) => {
    if (!req.session || !req.session.isAdmin) {
        return res.status(401).json({
            message: "Please login first"
        });
    }

    upload.single("image")(req, res, (error) => {
        if (error) {
            return res.status(400).json({
                message: error.message
            });
        }

        if (!req.file) {
            return res.status(400).json({
                message: "Please select an image."
            });
        }

        res.json({
            image: "/uploads/" + req.file.filename
        });
    });
});
// Get total products
app.get("/api/admin/products/count", (req, res) => {
if (!req.session || !req.session.isAdmin) {
return res.status(401).json({
message: "Please login first"
});
}


const products = getProducts();

res.json({
    totalProducts: products.length
});


});
app.get("/test", (req, res) => {
    res.send("Server route is working!");
});
// ======================================
// ORDERS, PAYMENT, OFFERS & REPORTS API
// ======================================

const ordersFile = path.join(__dirname, "orders.json");
const settingsFile = path.join(__dirname, "settings.json");
const offersFile = path.join(__dirname, "offers.json");

function readData(file, defaultData = []) {
    if (!fs.existsSync(file)) {
        fs.writeFileSync(file, JSON.stringify(defaultData, null, 2));
    }
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

function saveData(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function adminOnly(req, res, next) {
    if (!req.session || !req.session.isAdmin) {
        return res.status(401).json({ message: "Please login first" });
    }
    next();
}
// CUSTOMER PHOTO UPLOAD
app.post("/api/customer-upload", (req, res) => {
    upload.single("image")(req, res, (error) => {
        if (error) {
            return res.status(400).json({ message: error.message });
        }

        if (!req.file) {
            return res.status(400).json({ message: "Photo upload failed." });
        }

        res.json({ image: "/uploads/" + req.file.filename });
    });
});
// CUSTOMER ORDER - SAVE
app.post("/api/orders", (req, res) => {
const { customerName, mobile, product, total, address, photo } = req.body;
    if (!customerName || !mobile || !product || !Number.isFinite(Number(total))) {
        return res.status(400).json({ message: "Please enter valid order details." });
    }

    const orders = readData(ordersFile);

    const order = {
        id: Date.now(),
        customerName,
        mobile,
        product,
        total: Number(total),
        address: address || "",
        photo: photo || "",
        status: "Pending",
        date: new Date().toISOString()
    };

    orders.push(order);
    saveData(ordersFile, orders);

    res.status(201).json({
        message: "Order saved successfully!",
        order
    });
});

// ADMIN - VIEW ORDERS
app.get("/api/admin/orders", adminOnly, (req, res) => {
    res.json(readData(ordersFile));
});

// ADMIN - UPDATE ORDER STATUS
app.put("/api/admin/orders/:id", adminOnly, (req, res) => {
    const orders = readData(ordersFile);
    const order = orders.find(o => o.id === Number(req.params.id));

    if (!order) {
        return res.status(404).json({ message: "Order not found." });
    }

    const allowed = ["Pending", "Confirmed", "Completed", "Cancelled"];

    if (!allowed.includes(req.body.status)) {
        return res.status(400).json({ message: "Invalid order status." });
    }

    order.status = req.body.status;
    saveData(ordersFile, orders);

    res.json({ message: "Order status updated.", order });
});

// PUBLIC - GET PAYMENT SETTINGS
app.get("/api/payment-settings", (req, res) => {
    res.json(readData(settingsFile, { upiId: "" }));
});

// ADMIN - UPDATE PAYMENT SETTINGS
app.put("/api/admin/payment-settings", adminOnly, (req, res) => {
    const upiId = String(req.body.upiId || "").trim();

    if (!upiId || !upiId.includes("@")) {
        return res.status(400).json({ message: "Enter a valid UPI ID." });
    }

    const settings = { upiId };
    saveData(settingsFile, settings);

    res.json({ message: "UPI settings saved.", settings });
});

// PUBLIC - VIEW ACTIVE OFFERS
app.get("/api/offers", (req, res) => {
    res.json(readData(offersFile));
});

// ADMIN - VIEW OFFERS
app.get("/api/admin/offers", adminOnly, (req, res) => {
    res.json(readData(offersFile));
});

// ADMIN - ADD OFFER
app.post("/api/admin/offers", adminOnly, (req, res) => {
    const { title, discount } = req.body;

    if (!title || !Number.isFinite(Number(discount)) ||
        Number(discount) <= 0 || Number(discount) > 100) {
        return res.status(400).json({ message: "Enter a valid offer and discount (1–100%)." });
    }

    const offers = readData(offersFile);
    const offer = {
        id: Date.now(),
        title: String(title).trim(),
        discount: Number(discount)
    };

    offers.push(offer);
    saveData(offersFile, offers);

    res.status(201).json({ message: "Offer added.", offer });
});

// ADMIN - DELETE OFFER
app.delete("/api/admin/offers/:id", adminOnly, (req, res) => {
    const offers = readData(offersFile);
    const updated = offers.filter(o => o.id !== Number(req.params.id));

    if (updated.length === offers.length) {
        return res.status(404).json({ message: "Offer not found." });
    }

    saveData(offersFile, updated);
    res.json({ message: "Offer deleted." });
});

// ADMIN - PHOTO MANAGEMENT
app.get("/api/admin/photos", adminOnly, (req, res) => {
    const photos = fs.readdirSync(uploadFolder)
        .filter(name => /\.(jpg|jpeg|png|webp)$/i.test(name))
        .map(name => ({
            filename: name,
            url: "/uploads/" + name
        }));

    res.json(photos);
});

// ADMIN - DELETE PHOTO
app.delete("/api/admin/photos/:filename", adminOnly, (req, res) => {
    const filename = path.basename(req.params.filename);
    const filePath = path.join(uploadFolder, filename);

    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ message: "Photo not found." });
    }

    fs.unlinkSync(filePath);
    res.json({ message: "Photo deleted." });
});

// ADMIN - BUSINESS REPORTS
app.get("/api/admin/reports", adminOnly, (req, res) => {
    const orders = readData(ordersFile);

    const validOrders = orders.filter(o => o.status !== "Cancelled");
    const completedOrders = orders.filter(o => o.status === "Completed");
    const pendingOrders = orders.filter(o => o.status === "Pending");

    res.json({
        totalOrders: orders.length,
        pendingOrders: pendingOrders.length,
        completedOrders: completedOrders.length,
        totalSales: completedOrders.reduce((sum, o) => sum + Number(o.total || 0), 0)
    });
});
app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running at http://localhost:${PORT}`);
});