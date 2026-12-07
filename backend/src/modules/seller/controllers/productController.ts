import { Request, Response } from "express";
import { hasActiveSubscription } from "../../../utils/platformStore";
import mongoose from "mongoose";
import Product from "../../../models/Product";
import Shop from "../../../models/Shop";
import Seller from "../../../models/Seller";
import Category from "../../../models/Category";
import SubCategory from "../../../models/SubCategory";
import Tax from "../../../models/Tax";
import { asyncHandler } from "../../../utils/asyncHandler";
import { SHIPPING_WEIGHT_REQUIRED_MESSAGE, PICKUP_DETAILS_TO_PUBLISH_MESSAGE, SAVED_HIDDEN_NOTE, wantsPublish, sellerHasPickupDetails } from "../../../services/sellerReadinessService";

function toSlug(str: string): string {
  return (
    str
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item"
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolve or dynamically create Category if merchant typed "Other" or custom name
 */
/** Shipping weight per unit, used by external delivery (Adloggs) bookings. Empty clears it. */
import { normalizeShippingWeight, SHIPPING_WEIGHT_MESSAGE } from "../../../utils/shippingWeight";
export { normalizeShippingWeight, SHIPPING_WEIGHT_MESSAGE };

async function resolveDynamicCategory(
  catInput: any,
  customCatInput: any,
  headerCatId?: any
): Promise<mongoose.Types.ObjectId | null> {
  const custom = String(customCatInput || "").trim();
  const raw = String(catInput || "").trim();
  const targetName = custom || (raw !== "__other__" && !mongoose.Types.ObjectId.isValid(raw) ? raw : "");

  if (targetName) {
    let doc = await Category.findOne({
      name: { $regex: new RegExp(`^${escapeRegExp(targetName)}$`, "i") },
    });
    if (!doc) {
      doc = await Category.create({
        name: targetName,
        slug: `${toSlug(targetName)}-${Date.now().toString(36)}`,
        headerCategoryId: headerCatId || undefined,
        status: "Active",
      });
    }
    return doc._id as mongoose.Types.ObjectId;
  }

  if (raw && raw !== "__other__" && mongoose.Types.ObjectId.isValid(raw)) {
    return new mongoose.Types.ObjectId(raw);
  }
  return null;
}

/**
 * Resolve or dynamically create SubCategory if merchant typed "Other" or custom name
 */
async function resolveDynamicSubcategory(
  subcatInput: any,
  customSubcatInput: any,
  categoryId?: any
): Promise<mongoose.Types.ObjectId | null> {
  const custom = String(customSubcatInput || "").trim();
  const raw = String(subcatInput || "").trim();
  const targetName = custom || (raw !== "__other__" && !mongoose.Types.ObjectId.isValid(raw) ? raw : "");

  if (targetName) {
    const query: any = {
      name: { $regex: new RegExp(`^${escapeRegExp(targetName)}$`, "i") },
    };
    if (categoryId && mongoose.Types.ObjectId.isValid(categoryId)) {
      query.category = categoryId;
    }

    let doc = await SubCategory.findOne(query);
    if (!doc) {
      if (!categoryId || !mongoose.Types.ObjectId.isValid(categoryId)) {
        return null;
      }
      doc = await SubCategory.create({
        name: targetName,
        category: categoryId,
      });
    }
    return doc._id as mongoose.Types.ObjectId;
  }

  if (raw && raw !== "__other__" && mongoose.Types.ObjectId.isValid(raw)) {
    return new mongoose.Types.ObjectId(raw);
  }
  return null;
}

/**
 * Resolve or dynamically create Tax if merchant typed "Other" or custom rate
 */
async function resolveDynamicTax(
  taxInput: any,
  customTaxInput: any
): Promise<mongoose.Types.ObjectId | null> {
  const custom = String(customTaxInput || "").trim();
  const raw = String(taxInput || "").trim();

  let rateStr = custom || (raw !== "__other__" && !mongoose.Types.ObjectId.isValid(raw) ? raw : "");
  if (rateStr) {
    const num = parseFloat(rateStr.replace(/[^0-9.]/g, ""));
    if (!isNaN(num) && num >= 0 && num <= 100) {
      let doc = await Tax.findOne({
        $or: [
          { percentage: num },
          { name: { $regex: new RegExp(`^GST ${num}%$`, "i") } },
        ],
      });
      if (!doc) {
        doc = await Tax.create({
          name: `GST ${num}%`,
          percentage: num,
          status: "Active",
        });
      }
      return doc._id as mongoose.Types.ObjectId;
    }
  }

  if (raw && raw !== "__other__" && mongoose.Types.ObjectId.isValid(raw)) {
    return new mongoose.Types.ObjectId(raw);
  }
  return null;
}

/**
 * Ensure the authenticated seller's account is approved before allowing
 * write operations. Pending/Rejected sellers must not be able to add or
 * modify products. (#148/#306)
 */
async function ensureSellerApproved(sellerId: string): Promise<string | null> {
  const seller = await Seller.findById(sellerId).select("status subscription isPlatformStore");
  if (!seller) return "Seller account not found.";
  if (seller.status !== "Approved") {
    return "Your seller account is awaiting admin approval. You can add products once approved.";
  }
  const sub = seller.subscription;
  const hasActiveSub = hasActiveSubscription(seller);
  if (!hasActiveSub && (sub || process.env.NODE_ENV !== 'test')) {
    return "Your store does not have an active subscription. Please subscribe to continue managing products.";
  }
  return null;
}

/**
 * Create a new product
 */
export const createProduct = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user?.userId || (req as any).user?.id || (req as any).user?._id;
    const productData = req.body;

    // Block pending/rejected sellers from creating products (#148/#306)
    const approvalError = await ensureSellerApproved(sellerId);
    if (approvalError) {
      return res.status(403).json({ success: false, message: approvalError });
    }

    // Ensure sellerId matches authenticated seller
    if (productData.sellerId && productData.sellerId !== sellerId) {
      return res.status(403).json({
        success: false,
        message: "You can only create products for your own account",
      });
    }

    // Only fields a seller is allowed to set.
    //
    // The payload used to be spread wholesale into the model, so a seller could
    // set `rating: 5`, `reviewsCount: 999`, `approvedBy`, `approvedAt` or
    // `commission` on their own listings and game search placement. (#H-22)
    const SELLER_WRITABLE_FIELDS = [
      "productName", "smallDescription", "description",
      "mainImage", "galleryImages",
      "price", "discPrice", "compareAtPrice", "stock", "sku", "barcode",
      "variationType", "variations",
      "publish", "popular", "dealOfDay",
      "manufacturer", "madeIn", "fssaiLicNo", "foodType", "totalAllowedQuantity",
      "isReturnable", "maxReturnDays", "returnPolicyText",
      "seoTitle", "seoKeywords", "seoDescription", "seoImageAlt",
      "pack", "shelfLife", "marketer", "tags",
      "isShopByStoreOnly", "shopId", "tax",
      "isHomemade", "homemadeCategory", "homemadeSubcategory",
      "customCategory", "customSubcategory", "customTaxRate",
      "shippingWeightKg",
    ];

    const safeData: Record<string, any> = {};
    for (const f of SELLER_WRITABLE_FIELDS) {
      if (productData[f] !== undefined) safeData[f] = productData[f];
    }
    if (safeData.shippingWeightKg !== undefined) {
      const weight = normalizeShippingWeight(safeData.shippingWeightKg);
      if (weight === "INVALID") return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_MESSAGE });
      if (weight === null) delete safeData.shippingWeightKg; else safeData.shippingWeightKg = weight;
    }
    // Every new product needs a shipping weight (delivery partners book by weight).
    if (safeData.shippingWeightKg === undefined) {
      return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_REQUIRED_MESSAGE });
    }

    if (safeData.isHomemade !== undefined) {
      safeData.isHomemade = safeData.isHomemade === true || safeData.isHomemade === "true" || safeData.isHomemade === "Yes";
      if (safeData.isHomemade && !safeData.homemadeCategory && (productData.categoryId || productData.category)) {
        safeData.homemadeCategory = (productData.categoryId || productData.category).toString();
      }
    }

    const resolvedCategory = await resolveDynamicCategory(
      productData.categoryId || productData.category,
      productData.customCategory,
      productData.headerCategoryId
    );

    const resolvedSubcategory = await resolveDynamicSubcategory(
      productData.subcategoryId || productData.subcategory,
      productData.customSubcategory,
      resolvedCategory
    );

    const resolvedTax = await resolveDynamicTax(
      productData.taxId || productData.tax,
      productData.customTaxRate
    );

    const newProductData: any = {
      ...safeData,
      seller: sellerId, // Map sellerId to seller
      headerCategoryId: productData.headerCategoryId || null,
      category: resolvedCategory,
      subcategory: resolvedSubcategory,
      subSubCategory: productData.subSubCategoryId || productData.subSubCategory || null,
      brand: productData.brandId || productData.brand || null,
      tax: resolvedTax,
      mainImage: productData.mainImageUrl || productData.mainImage,
      galleryImages: productData.galleryImageUrls || productData.galleryImages || [],
    };

    // Map variations: Ensure 'title' from frontend is mapped to 'value' (or name) expected by Schema
    if (newProductData.variations) {
      newProductData.variations = newProductData.variations.map((v: any) => ({
        ...v,
        value: v.value || v.title, // Map title to value
        name: v.name || "Variation", // Default name
        discPrice: v.discPrice || 0,
        status: v.status || "Available",
      }));
    }

    // 3. Set Price and Stock from Variations
    // The Product model requires a top-level price and stock
    if (newProductData.variations && newProductData.variations.length > 0) {
      // Use the price of the first variation as the base price
      newProductData.price = newProductData.variations[0].price;
      newProductData.discPrice = newProductData.variations[0].discPrice || 0;
      if (!newProductData.compareAtPrice && newProductData.variations[0].price) {
        newProductData.compareAtPrice = newProductData.variations[0].price;
      }
      if (
        newProductData.compareAtPrice &&
        newProductData.discPrice &&
        newProductData.compareAtPrice > newProductData.discPrice
      ) {
        newProductData.discount = Math.round(
          ((newProductData.compareAtPrice - newProductData.discPrice) /
            newProductData.compareAtPrice) *
            100
        );
      }

      // Calculate total stock (sum of all variations)
      newProductData.stock = newProductData.variations.reduce(
        (acc: number, curr: any) => acc + (parseInt(curr.stock) || 0),
        0
      );
    }

    // 4. Validate Price (Model requirement)
    if (newProductData.price === undefined || newProductData.price === null) {
      return res.status(400).json({
        success: false,
        message: "Product price is required (add at least one variation)",
      });
    }

    // 5. Clean up undefined or empty fields
    if (!newProductData.headerCategoryId)
      delete newProductData.headerCategoryId;
    if (!newProductData.subcategory) delete newProductData.subcategory;
    if (!newProductData.subSubCategory) delete newProductData.subSubCategory;
    if (!newProductData.brand) delete newProductData.brand;
    if (!newProductData.tax) delete newProductData.tax;
    if (!newProductData.shopId) delete newProductData.shopId;
    if (newProductData.isShopByStoreOnly && !newProductData.category) {
      delete newProductData.category;
    } else if (!newProductData.category) {
      return res.status(400).json({
        success: false,
        message: "Please select or provide a valid category for the product.",
      });
    }

    if (!newProductData.tax) {
      delete newProductData.tax;
    }

    delete newProductData.customCategory;
    delete newProductData.customSubcategory;
    delete newProductData.customTaxRate;

    // Validate variation prices
    if (productData.variations && Array.isArray(productData.variations)) {
      for (const variation of productData.variations) {
        if (Number(variation.discPrice) > Number(variation.price)) {
          return res.status(400).json({
            success: false,
            message: `Discounted price (${variation.discPrice}) cannot be greater than price (${variation.price}) for variation ${variation.title || variation.value || 'variation'}`,
          });
        }
      }
    }

    // 6. Set product status - All products are published automatically without approval
    newProductData.publish = productData.publish === undefined ? true : productData.publish === true || productData.publish === "true";
    // A store without pickup details cannot publish: the product is kept, but hidden.
    const savedHidden = newProductData.publish && !(await sellerHasPickupDetails(sellerId));
    if (savedHidden) newProductData.publish = false;
    newProductData.status = "Active";
    newProductData.requiresApproval = false;

    // Set default values for other required fields if not provided
    if (!newProductData.popular) newProductData.popular = false;
    if (!newProductData.dealOfDay) newProductData.dealOfDay = false;
    if (!newProductData.isReturnable) newProductData.isReturnable = false;
    if (!newProductData.rating) newProductData.rating = 0;
    if (!newProductData.reviewsCount) newProductData.reviewsCount = 0;
    if (!newProductData.discount) newProductData.discount = 0;
    if (!newProductData.tags) newProductData.tags = [];

    // Handle Shop by Store fields
    if (productData.isShopByStoreOnly !== undefined) {
      newProductData.isShopByStoreOnly = productData.isShopByStoreOnly === true || productData.isShopByStoreOnly === "true";
    }
    if (productData.shopId) {
      newProductData.shopId = productData.shopId;
    } else if (newProductData.isShopByStoreOnly) {
      // If shop by store only is true but no shopId provided, set to null
      newProductData.shopId = null;
    }

    const product = await Product.create(newProductData);

    return res.status(201).json({
      success: true,
      message: savedHidden ? `Product created. ${SAVED_HIDDEN_NOTE}` : "Product created successfully",
      data: product,
      ...(savedHidden ? { savedHidden: true } : {}),
    });
  }
);

/**
 * Get seller's products with filters
 */
export const getProducts = asyncHandler(async (req: Request, res: Response) => {
  const sellerId = (req as any).user.userId;
  const {
    search,
    category,
    status,
    stock,
    page = "1",
    limit = "10",
    sortBy = "createdAt",
    sortOrder = "desc",
  } = req.query;

  // Build query
  const query: any = { seller: sellerId };

  // Search filter
  if (search) {
    query.$or = [
      { productName: { $regex: search, $options: "i" } },
      { smallDescription: { $regex: search, $options: "i" } },
      { tags: { $in: [new RegExp(search as string, "i")] } },
    ];
  }

  // Category filter
  if (category) {
    query.category = category;
  }

  // Status filter (publish, popular, dealOfDay)
  if (status) {
    if (status === "published") {
      query.publish = true;
    } else if (status === "unpublished") {
      query.publish = false;
    } else if (status === "popular") {
      query.popular = true;
    } else if (status === "dealOfDay") {
      query.dealOfDay = true;
    }
  }

  // Stock filter
  if (stock === "inStock") {
    query.stock = { $gt: 0 };
  } else if (stock === "outOfStock") {
    // Check for products where total stock is 0
    // This implies all variations are out of stock
    query.stock = 0;
  }

  // Pagination
  const pageNum = parseInt(page as string);
  const limitNum = parseInt(limit as string);
  const skip = (pageNum - 1) * limitNum;

  // Sort
  const sort: any = {};
  sort[sortBy as string] = sortOrder === "asc" ? 1 : -1;

  const products = await Product.find(query)
    .populate("category", "name")
    .populate("subcategory", "name")
    .populate("brand", "name")
    .populate("tax", "name percentage")
    .sort(sort)
    .skip(skip)
    .limit(limitNum);

  const total = await Product.countDocuments(query);

  return res.status(200).json({
    success: true,
    message: "Products fetched successfully",
    data: products,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      pages: Math.ceil(total / limitNum),
    },
  });
});

/**
 * Get product by ID
 */
export const getProductById = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user.userId;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Product ID format",
      });
    }

    // Prevent reserved route names from being treated as product IDs
    const reservedRoutes = ["shops", "brands"];
    if (reservedRoutes.includes(id)) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    const product = await Product.findOne({ _id: id, seller: sellerId })
      .populate("category", "name")
      .populate("subcategory", "name")
      .populate("headerCategoryId", "name slug")
      .populate("brand", "name")
      .populate("tax", "name percentage");

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product fetched successfully",
      data: product,
    });
  }
);

/**
 * Update product
 */
export const updateProduct = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user?.userId || (req as any).user?.id || (req as any).user?._id;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Product ID format",
      });
    }

    // Block pending/rejected sellers from modifying products (#148/#306)
    const approvalError = await ensureSellerApproved(sellerId);
    if (approvalError) {
      return res.status(403).json({ success: false, message: approvalError });
    }

    const allowed = new Set(["productName", "smallDescription", "description", "mainImage", "mainImageUrl", "galleryImages", "galleryImageUrls", "price", "discPrice", "compareAtPrice", "stock", "sku", "barcode", "variationType", "variations", "publish", "popular", "dealOfDay", "manufacturer", "madeIn", "fssaiLicNo", "foodType", "totalAllowedQuantity", "isReturnable", "maxReturnDays", "returnPolicyText", "seoTitle", "seoKeywords", "seoDescription", "seoImageAlt", "pack", "shelfLife", "marketer", "tags", "isShopByStoreOnly", "shopId", "tax", "taxId", "isHomemade", "homemadeCategory", "homemadeSubcategory", "headerCategoryId", "category", "categoryId", "subcategory", "subcategoryId", "subSubCategory", "subSubCategoryId", "brand", "brandId", "customCategory", "customSubcategory", "customTaxRate"]);
    const updateData: any = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.has(key)));
    if (req.body.shippingWeightKg !== undefined) {
      const weight = normalizeShippingWeight(req.body.shippingWeightKg);
      if (weight === "INVALID") return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_MESSAGE });
      // A blank weight leaves the saved one unchanged (it can no longer be removed).
      if (weight === null) delete updateData.shippingWeightKg; else updateData.shippingWeightKg = weight;
    }

    // Remove sellerId from update data if present (cannot change owner)
    delete updateData.sellerId;

    // Map frontend field names to model field names (same as createProduct)
    if (updateData.headerCategoryId !== undefined) {
      // Allow null/empty to clear header category
      updateData.headerCategoryId = updateData.headerCategoryId || null;
    }
    if (updateData.categoryId) {
      updateData.category = updateData.categoryId;
      delete updateData.categoryId;
    }
    if (updateData.subcategoryId !== undefined) {
      updateData.subcategory = updateData.subcategoryId || null;
      delete updateData.subcategoryId;
    }
    if (updateData.subSubCategoryId !== undefined) {
      updateData.subSubCategory = updateData.subSubCategoryId || null;
      delete updateData.subSubCategoryId;
    }
    if (updateData.brandId !== undefined) {
      updateData.brand = updateData.brandId || null;
      delete updateData.brandId;
    }
    if (updateData.taxId !== undefined) {
      updateData.tax = updateData.taxId || null;
      delete updateData.taxId;
    }

    // Dynamically resolve custom / "Other" category, subcategory and tax
    if (updateData.category !== undefined || updateData.customCategory !== undefined) {
      const resolvedCategory = await resolveDynamicCategory(
        updateData.category,
        updateData.customCategory,
        updateData.headerCategoryId
      );
      if (resolvedCategory) {
        updateData.category = resolvedCategory;
      }
      delete updateData.customCategory;
    }

    if (updateData.subcategory !== undefined || updateData.customSubcategory !== undefined) {
      const resolvedSubcategory = await resolveDynamicSubcategory(
        updateData.subcategory,
        updateData.customSubcategory,
        updateData.category
      );
      updateData.subcategory = resolvedSubcategory;
      delete updateData.customSubcategory;
    }

    if (updateData.tax !== undefined || updateData.customTaxRate !== undefined) {
      const resolvedTax = await resolveDynamicTax(
        updateData.tax,
        updateData.customTaxRate
      );
      updateData.tax = resolvedTax;
      delete updateData.customTaxRate;
    }
    if (updateData.subcategory === "") updateData.subcategory = null;
    if (updateData.subSubCategory === "") updateData.subSubCategory = null;
    if (updateData.brand === "") updateData.brand = null;
    if (updateData.tax === "") updateData.tax = null;
    if (updateData.mainImageUrl) {
      updateData.mainImage = updateData.mainImageUrl;
      delete updateData.mainImageUrl;
    }
    if (updateData.galleryImageUrls) {
      updateData.galleryImages = updateData.galleryImageUrls;
      delete updateData.galleryImageUrls;
    }

    if (updateData.isHomemade !== undefined) {
      updateData.isHomemade = updateData.isHomemade === true || updateData.isHomemade === "true" || updateData.isHomemade === "Yes";
      if (updateData.isHomemade && !updateData.homemadeCategory && updateData.category) {
        updateData.homemadeCategory = updateData.category.toString();
      }
    }

    // Validate variations if provided
    if (updateData.variations) {
      if (updateData.variations.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Product must have at least one variation",
        });
      }

      // Map variations and validate prices
      updateData.variations = updateData.variations.map((v: any) => ({
        ...v,
        value: v.value || v.title,
        name: v.name || "Variation",
        discPrice: v.discPrice || 0,
        status: v.status || "Available",
      }));

      for (const variation of updateData.variations) {
        if (Number(variation.discPrice) > Number(variation.price)) {
          return res.status(400).json({
            success: false,
            message: `Discounted price cannot be greater than price for variation ${variation.title || variation.value
              }`,
          });
        }
      }

      // Sync top-level price and stock from variations (same as createProduct)
      updateData.price = updateData.variations[0].price;
      updateData.discPrice = updateData.variations[0].discPrice || 0;
      if (!updateData.compareAtPrice && updateData.variations[0].price) {
        updateData.compareAtPrice = updateData.variations[0].price;
      }
      if (
        updateData.compareAtPrice &&
        updateData.discPrice &&
        updateData.compareAtPrice > updateData.discPrice
      ) {
        updateData.discount = Math.round(
          ((updateData.compareAtPrice - updateData.discPrice) /
            updateData.compareAtPrice) *
            100
        );
      } else {
        updateData.discount = 0;
      }
      updateData.stock = updateData.variations.reduce(
        (acc: number, curr: any) => acc + (parseInt(curr.stock) || 0),
        0
      );
    }

    // Handle Shop by Store fields
    if (updateData.isShopByStoreOnly !== undefined) {
      updateData.isShopByStoreOnly = updateData.isShopByStoreOnly === true || updateData.isShopByStoreOnly === "true";
    }
    if (updateData.shopId !== undefined) {
      // Allow null to clear shopId
      updateData.shopId = updateData.shopId || null;
    } else if (updateData.isShopByStoreOnly === false) {
      // If shop by store only is false, clear shopId
      updateData.shopId = null;
    }

    // Use findOne and then save to trigger pre-save hooks
    const product = await Product.findOne({ _id: id, seller: sellerId });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    if (req.body.expectedVersion !== undefined && Number(req.body.expectedVersion) !== product.__v) {
      return res.status(409).json({ success: false, message: "Product stock or details changed. Refresh before saving." });
    }
    // A hidden product of a store without pickup details stays hidden; the edit itself is saved.
    let keptHidden = false;
    if ("publish" in updateData && wantsPublish(updateData.publish) && !product.publish && !(await sellerHasPickupDetails(sellerId))) {
      updateData.publish = false;
      keptHidden = true;
    }
    // Apply updates
    Object.assign(product, updateData);

    // If variations were updated, mark as modified
    if (updateData.variations) {
      product.markModified("variations");
    }

    await product.save();

    // Re-populate for response
    const populatedProduct = await Product.findById(product._id)
      .populate("category", "name")
      .populate("subcategory", "name")
      .populate("headerCategoryId", "name slug")
      .populate("brand", "name")
      .populate("tax", "name percentage");

    return res.status(200).json({
      success: true,
      message: keptHidden ? `Product updated. ${SAVED_HIDDEN_NOTE}` : "Product updated successfully",
      data: populatedProduct,
      ...(keptHidden ? { savedHidden: true } : {}),
    });
  }
);

/**
 * Delete product
 */
export const deleteProduct = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user.userId;

    // (#H-23) the approval gate previously covered only create and update.
    const approvalError = await ensureSellerApproved(sellerId);
    if (approvalError) {
      return res.status(403).json({ success: false, message: approvalError });
    }
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Product ID format",
      });
    }

    const product = await Product.findOneAndDelete({
      _id: id,
      seller: sellerId,
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });
  }
);

/**
 * Update stock for a product variation
 */
export const updateStock = asyncHandler(async (req: Request, res: Response) => {
  const sellerId = (req as any).user.userId;

  const approvalError = await ensureSellerApproved(sellerId);
  if (approvalError) {
    return res.status(403).json({ success: false, message: approvalError });
  }

  const { id, variationId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid Product ID format",
    });
  }

  if (variationId && !mongoose.Types.ObjectId.isValid(variationId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid Variation ID format",
    });
  }
  const { stock, status } = req.body;

  const product = await Product.findOne({ _id: id, seller: sellerId });

  if (!product) {
    return res.status(404).json({
      success: false,
      message: "Product not found",
    });
  }

  const variation: any = product.variations?.find(
    (v: any) => v._id?.toString() === variationId
  );
  if (!variation) {
    return res.status(404).json({
      success: false,
      message: "Variation not found",
    });
  }

  if (stock !== undefined) {
    variation.stock = stock;
    // Automatically update status based on stock
    if (stock === 0) {
      variation.status = "Sold out";
    } else if (stock > 0 && variation.status === "Sold out") {
      variation.status = "Available";
    }
  }
  if (status) {
    variation.status = status;
  }

  // Recalculate top-level aggregate stock
  if (product.variations && product.variations.length > 0) {
    product.stock = product.variations.reduce(
      (acc: number, curr: any) => acc + (parseInt(curr.stock) || 0),
      0
    );
  }

  // Mark variations as modified since we updated a sub-document field
  product.markModified("variations");
  await product.save();

  return res.status(200).json({
    success: true,
    message: "Stock updated successfully",
    data: product,
  });
});

/**
 * Update product status (publish, popular, dealOfDay)
 */
export const updateProductStatus = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user.userId;

    const approvalError = await ensureSellerApproved(sellerId);
    if (approvalError) {
      return res.status(403).json({ success: false, message: approvalError });
    }
    const { id } = req.params;
    const { publish, popular, dealOfDay } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Product ID format",
      });
    }

    // Publishing needs the store's pickup details; already-live products are unaffected.
    if (wantsPublish(publish) && !(await sellerHasPickupDetails(sellerId))) {
      const current = await Product.findOne({ _id: id, seller: sellerId }).select("publish").lean();
      if (current && !(current as any).publish) {
        return res.status(409).json({ success: false, message: PICKUP_DETAILS_TO_PUBLISH_MESSAGE });
      }
    }

    const updateData: any = {};
    if (publish !== undefined) updateData.publish = publish;
    if (popular !== undefined) updateData.popular = popular;
    if (dealOfDay !== undefined) updateData.dealOfDay = dealOfDay;

    const product = await Product.findOneAndUpdate(
      { _id: id, seller: sellerId },
      updateData,
      { new: true, runValidators: true }
    );

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product status updated successfully",
      data: product,
    });
  }
);

/**
 * Bulk update stock for multiple products/variations
 */
export const bulkUpdateStock = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = (req as any).user.userId;

    const approvalError = await ensureSellerApproved(sellerId);
    if (approvalError) {
      return res.status(403).json({ success: false, message: approvalError });
    }
    const { updates } = req.body; // Array of { productId, variationId, stock }

    if (!Array.isArray(updates)) {
      return res.status(400).json({
        success: false,
        message: "Updates must be an array",
      });
    }

    const results = [];
    for (const update of updates) {
      const { productId, variationId, stock } = update;

      const product = await Product.findOne({
        _id: productId,
        seller: sellerId,
      });
      if (product) {
        const variation: any = product.variations?.find(
          (v: any) => v._id?.toString() === variationId
        );
        if (variation) {
          variation.stock = stock;
          if (stock === 0) variation.status = "Sold out";
          else if (stock > 0 && variation.status === "Sold out")
            variation.status = "In stock";

          await product.save();
          results.push({ productId, variationId, success: true });
        } else {
          results.push({
            productId,
            variationId,
            success: false,
            message: "Variation not found",
          });
        }
      } else {
        results.push({
          productId,
          variationId,
          success: false,
          message: "Product not found",
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: "Bulk stock update processed",
      data: results,
    });
  }
);

/**
 * Get all active shops (for seller to select when creating shop-by-store-only products)
 */
export const getShops = asyncHandler(async (_req: Request, res: Response) => {
  const shops = await Shop.find({ isActive: true })
    .select("_id name storeId image")
    .sort({ order: 1, name: 1 })
    .lean();

  return res.status(200).json({
    success: true,
    message: "Shops fetched successfully",
    data: shops || [],
  });
});
