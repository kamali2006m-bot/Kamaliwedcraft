require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const multer = require("multer");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;
const root = path.join(__dirname, "..");
const productsFile = path.join(__dirname, "products.json");
const offersFile = path.join(__dirname, "offers.json");
const settingsFile = path.join(__dirname, "settings.json");

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing Supabase environment variables.");
  process.exit(1);
}
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

app.set("trust proxy", 1);
app.use(cors({ origin: ["http://127.0.0.1:5500", "http://localhost:5500"], methods: ["GET","POST","PUT","DELETE","OPTIONS"], credentials: true }));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 30 * 60 * 1000 }
}));
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => ["image/jpeg","image/png","image/webp"].includes(file.mimetype)
    ? cb(null, true) : cb(new Error("JPG, PNG or WEBP images only."))
});
function adminOnly(req,res,next) {
  if (!req.session || !req.session.isAdmin) return res.status(401).json({message:"Please login first"});
  next();
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,"utf8")); } catch (_) { return fallback; }
}
function extFor(file) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  return [".jpg",".jpeg",".png",".webp"].includes(ext) ? ext :
    (file.mimetype === "image/png" ? ".png" : file.mimetype === "image/webp" ? ".webp" : ".jpg");
}
function productUrl(p) { return supabase.storage.from("product-images").getPublicUrl(p).data.publicUrl; }
function mapOrder(row, photo) {
  return { id:row.id, customerName:row.customer_name, mobile:row.mobile, product:row.product,
    total:Number(row.total||0), address:row.address||"", photo:photo||"", status:row.status||"Pending", date:row.date };
}
async function initSupabase() {
  const check = await supabase.from("products").select("id").limit(1);
  if (check.error) throw check.error;
  if (!check.data.length) {
    const old = readJson(productsFile, []);
    const rows = [];
    for (const p of old) {
      let image = p.image || "";
      const filename = path.basename(image);
      const local = path.join(__dirname,"uploads",filename);
      if (image.startsWith("/uploads/") && fs.existsSync(local)) {
        const buffer = fs.readFileSync(local);
        const ext = path.extname(filename).toLowerCase();
        const objectPath = "products/" + filename;
        const {error} = await supabase.storage.from("product-images").upload(objectPath,buffer,{
          contentType:ext===".png"?"image/png":ext===".webp"?"image/webp":"image/jpeg",upsert:true
        });
        if (error) throw error;
        image = productUrl(objectPath);
      }
      rows.push({id:p.id,name:p.name,price:Number(p.price||0),image,description:p.description||""});
    }
    if (rows.length) {
      const {error} = await supabase.from("products").upsert(rows);
      if (error) throw error;
      console.log("Migrated existing product records:",rows.length);
    }
  }
  const offersCheck = await supabase.from("offers").select("id").limit(1);
  if (offersCheck.error) throw offersCheck.error;
  if (!offersCheck.data.length) {
    const offers = readJson(offersFile,[]);
    if (offers.length) {
      const {error} = await supabase.from("offers").upsert(offers.map(o=>({id:o.id,title:o.title,discount:Number(o.discount)})));
      if (error) throw error;
    }
  }
  const {data:setting,error:settingError} = await supabase.from("settings").select("key").eq("key","payment").maybeSingle();
  if (settingError) throw settingError;
  if (!setting) {
    const oldSettings = readJson(settingsFile,{upiId:""});
    const {error} = await supabase.from("settings").upsert({key:"payment",value:{upiId:oldSettings.upiId||""}});
    if (error) throw error;
  }
  console.log("Supabase initialization completed.");
}

app.get("/",(req,res)=>res.sendFile(path.join(root,"index.html")));
app.get("/index.html",(req,res)=>res.sendFile(path.join(root,"index.html")));
app.get("/admin.html",(req,res)=>res.sendFile(path.join(root,"admin.html")));
app.get("/admin",(req,res)=>res.sendFile(path.join(root,"admin.html")));
app.get("/dashboard.html",(req,res)=>res.sendFile(path.join(root,"dashboard.html")));
app.use("/images",express.static(path.join(root,"images")));
app.get("/test",(req,res)=>res.send("Server route is working!"));

app.post("/api/admin/login",async(req,res)=>{
  try {
    const {username,password}=req.body;
    if(!username||!password||!ADMIN_USERNAME||!ADMIN_PASSWORD||!process.env.SESSION_SECRET)
      return res.status(400).json({success:false,message:"Please check the login details and server settings."});
    const okUser=username===ADMIN_USERNAME;
    const okPass=await bcrypt.compare(password,await bcrypt.hash(ADMIN_PASSWORD,10));
    if(!okUser||!okPass) return res.status(401).json({success:false,message:"Invalid username or password."});
    req.session.isAdmin=true;
    res.json({success:true,message:"Login successful!"});
  } catch(e) { console.error(e); res.status(500).json({success:false,message:"Server error. Please try again."}); }
});
app.get("/api/admin/check",(req,res)=>res.json({loggedIn:req.session.isAdmin===true}));
app.post("/api/admin/logout",(req,res)=>req.session.destroy(err=>{
  if(err) return res.status(500).json({success:false,message:"Unable to log out."});
  res.clearCookie("connect.sid"); res.json({success:true,message:"Logged out successfully."});
}));

app.get("/api/products",async(req,res)=>{
  const {data,error}=await supabase.from("products").select("*").order("id");
  if(error){console.error(error);return res.status(500).json({message:"Unable to load products"});}
  res.json(data||[]);
});
app.get("/api/admin/products",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("products").select("*").order("id");
  if(error)return res.status(500).json({message:"Unable to load products."});
  res.json(data||[]);
});
app.get("/api/admin/products/count",adminOnly,async(req,res)=>{
  const {count,error}=await supabase.from("products").select("*",{count:"exact",head:true});
  if(error)return res.status(500).json({message:"Unable to count products."});
  res.json({totalProducts:count||0});
});
app.post("/api/admin/products",adminOnly,async(req,res)=>{
  const {name,price,image,description}=req.body;
  if(!name||!price||Number(price)<=0)return res.status(400).json({message:"Enter a valid product name and price"});
  const product={id:Date.now(),name:name.trim(),price:Number(price),image:image||"",description:description||""};
  const {error}=await supabase.from("products").insert(product);
  if(error){console.error(error);return res.status(500).json({message:"Unable to save product."});}
  res.status(201).json({message:"Product added successfully!",product});
});
app.put("/api/admin/products/:id",adminOnly,async(req,res)=>{
  const {name,price,image,description}=req.body;
  if(!name||!price||Number(price)<=0)return res.status(400).json({message:"Enter a valid product name and price"});
  const {data,error}=await supabase.from("products").update({name:name.trim(),price:Number(price),image:image||"",description:description||""})
    .eq("id",Number(req.params.id)).select().maybeSingle();
  if(error)return res.status(500).json({message:"Unable to update product."});
  if(!data)return res.status(404).json({message:"Product not found"});
  res.json({message:"Product updated successfully!",product:data});
});
app.delete("/api/admin/products/:id",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("products").delete().eq("id",Number(req.params.id)).select("id");
  if(error)return res.status(500).json({message:"Unable to delete product."});
  if(!data||!data.length)return res.status(404).json({message:"Product not found"});
  res.json({message:"Product deleted successfully!"});
});

app.post("/api/admin/upload",adminOnly,(req,res)=>upload.single("image")(req,res,async err=>{
  if(err)return res.status(400).json({message:err.message});
  if(!req.file)return res.status(400).json({message:"Please select an image."});
  try {
    const key="products/"+crypto.randomUUID()+extFor(req.file);
    const {error}=await supabase.storage.from("product-images").upload(key,req.file.buffer,{contentType:req.file.mimetype,upsert:false});
    if(error)throw error;
    res.json({image:productUrl(key)});
  } catch(e){console.error(e);res.status(500).json({message:"Unable to upload product image."});}
}));
app.post("/api/customer-upload",(req,res)=>upload.single("image")(req,res,async err=>{
  if(err)return res.status(400).json({message:err.message});
  if(!req.file)return res.status(400).json({message:"Photo upload failed."});
  try {
    const key="customer/"+crypto.randomUUID()+extFor(req.file);
    const {error}=await supabase.storage.from("customer-uploads").upload(key,req.file.buffer,{contentType:req.file.mimetype,upsert:false});
    if(error)throw error;
    res.json({image:key});
  } catch(e){console.error(e);res.status(500).json({message:"Unable to upload customer photo."});}
}));

app.post("/api/orders",async(req,res)=>{
  const {customerName,mobile,product,total,address,photo}=req.body;
  if(!customerName||!mobile||!product||!Number.isFinite(Number(total)))return res.status(400).json({message:"Please enter valid order details."});
  const row={id:Date.now(),customer_name:customerName,mobile,product,total:Number(total),address:address||"",photo:photo||"",status:"Pending",date:new Date().toISOString()};
  const {data,error}=await supabase.from("orders").insert(row).select().single();
  if(error){console.error(error);return res.status(500).json({message:"Unable to save order. Please try again."});}
  res.status(201).json({message:"Order saved successfully!",order:mapOrder(data,"")});
});
app.get("/api/admin/orders",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("orders").select("*").order("date",{ascending:false});
  if(error)return res.status(500).json({message:"Unable to load orders."});
  const result=await Promise.all((data||[]).map(async row=>{
    let url="";
    if(row.photo){const signed=await supabase.storage.from("customer-uploads").createSignedUrl(row.photo,3600);if(!signed.error&&signed.data)url=signed.data.signedUrl;}
    return mapOrder(row,url);
  }));
  res.json(result);
});
app.delete("/api/admin/orders/:id",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("orders").delete().eq("id",Number(req.params.id)).select("id").maybeSingle();
  if(error)return res.status(500).json({message:"Unable to delete order."});
  if(!data)return res.status(404).json({message:"Order not found."});
  res.json({message:"Order deleted successfully."});
});
app.put("/api/admin/orders/:id",adminOnly,async(req,res)=>{
  if(!["Pending","Confirmed","Completed","Cancelled"].includes(req.body.status))return res.status(400).json({message:"Invalid order status."});
  const {data,error}=await supabase.from("orders").update({status:req.body.status}).eq("id",Number(req.params.id)).select().maybeSingle();
  if(error)return res.status(500).json({message:"Unable to update order."});
  if(!data)return res.status(404).json({message:"Order not found."});
  let url="";
  if(data.photo){const signed=await supabase.storage.from("customer-uploads").createSignedUrl(data.photo,3600);if(signed.data)url=signed.data.signedUrl;}
  res.json({message:"Order status updated.",order:mapOrder(data,url)});
});

app.get("/api/payment-settings",async(req,res)=>{
  const {data,error}=await supabase.from("settings").select("value").eq("key","payment").maybeSingle();
  if(error)return res.status(500).json({message:"Unable to load payment settings."});
  res.json(data?.value||{upiId:""});
});
app.put("/api/admin/payment-settings",adminOnly,async(req,res)=>{
  const upiId=String(req.body.upiId||"").trim();
  if(!upiId||!upiId.includes("@"))return res.status(400).json({message:"Enter a valid UPI ID."});
  const settings={upiId};
  const {error}=await supabase.from("settings").upsert({key:"payment",value:settings});
  if(error)return res.status(500).json({message:"Unable to save UPI settings."});
  res.json({message:"UPI settings saved.",settings});
});

app.get("/api/offers",async(req,res)=>{
  const {data,error}=await supabase.from("offers").select("*").order("id");
  if(error)return res.status(500).json({message:"Unable to load offers."});
  res.json(data||[]);
});
app.get("/api/admin/offers",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("offers").select("*").order("id");
  if(error)return res.status(500).json({message:"Unable to load offers."});
  res.json(data||[]);
});
app.post("/api/admin/offers",adminOnly,async(req,res)=>{
  const {title,discount}=req.body;
  if(!title||!Number.isFinite(Number(discount))||Number(discount)<=0||Number(discount)>100)
    return res.status(400).json({message:"Enter a valid offer and discount (1–100%)."});
  const offer={id:Date.now(),title:String(title).trim(),discount:Number(discount)};
  const {error}=await supabase.from("offers").insert(offer);
  if(error)return res.status(500).json({message:"Unable to add offer."});
  res.status(201).json({message:"Offer added.",offer});
});
app.delete("/api/admin/offers/:id",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("offers").delete().eq("id",Number(req.params.id)).select("id");
  if(error)return res.status(500).json({message:"Unable to delete offer."});
  if(!data||!data.length)return res.status(404).json({message:"Offer not found."});
  res.json({message:"Offer deleted."});
});

app.get("/api/admin/photos",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.storage.from("product-images").list("products",{limit:1000,sortBy:{column:"name",order:"asc"}});
  if(error)return res.status(500).json({message:"Unable to load photos."});
  res.json((data||[]).filter(x=>x.name).map(x=>({filename:x.name,url:productUrl("products/"+x.name)})));
});
app.delete("/api/admin/photos/:filename",adminOnly,async(req,res)=>{
  const filename=path.basename(req.params.filename);
  const {error}=await supabase.storage.from("product-images").remove(["products/"+filename]);
  if(error)return res.status(500).json({message:"Photo deletion failed."});
  res.json({message:"Photo deleted."});
});
app.get("/api/admin/reports",adminOnly,async(req,res)=>{
  const {data,error}=await supabase.from("orders").select("total,status");
  if(error)return res.status(500).json({message:"Unable to load reports."});
  const rows=data||[],completed=rows.filter(o=>o.status==="Completed");
  res.json({totalOrders:rows.length,pendingOrders:rows.filter(o=>o.status==="Pending").length,
    completedOrders:completed.length,totalSales:completed.reduce((sum,o)=>sum+Number(o.total||0),0)});
});

initSupabase().then(()=>{
  app.listen(PORT,"0.0.0.0",()=>console.log("Server running on port "+PORT));
}).catch(error=>{
  console.error("Supabase initialization failed:",error);
  process.exit(1);
});
