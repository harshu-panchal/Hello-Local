import { Request, Response } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../../../utils/asyncHandler";
import Category from "../../../models/Category";
import SubCategory from "../../../models/SubCategory";
import Brand from "../../../models/Brand";
import Product from "../../../models/Product";
import Inventory from "../../../models/Inventory";
import Seller from "../../../models/Seller";
import HeaderCategory from "../../../models/HeaderCategory";
import { cache } from "../../../utils/cache";
import { normalizeShippingWeight, SHIPPING_WEIGHT_MESSAGE } from "../../../utils/shippingWeight";
import { SHIPPING_WEIGHT_REQUIRED_MESSAGE, wantsPublish, sellerHasPickupDetails } from "../../../services/sellerReadinessService";

const ADMIN_SAVED_HIDDEN_NOTE = "The product is saved as hidden because the store has no pickup details yet (add them in Delivery Partner → Overview → Fix, or Admin Store Settings for the admin store).";

// ==================== Category Controllers ====================

/**
 * Create a new category
 */
export const createCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const {
      name,
      image,
      order,
      isBestseller,
      hasWarning,
      parentId,
      headerCategoryId,
      status = "Active",
    } = req.body;

    const trimmedName = (name || "").trim();
    if (!trimmedName) {
      return res.status(400).json({
        success: false,
        message: "Category name is required",
      });
    }

    if (trimmedName.length < 2) {
      return res.status(400).json({
        success: false,
        message: "Category name must be at least 2 characters",
      });
    }

    // Check duplicate name under same parent
    const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const existingCategory = await Category.findOne({
      parentId: parentId || null,
      name: { $regex: new RegExp(`^${escapedName}$`, "i") },
    });
    if (existingCategory) {
      return res.status(400).json({
        success: false,
        message: "A category with this name already exists at this level",
      });
    }

    let finalHeaderCategoryId = headerCategoryId;

    // Validate parent if provided
    if (parentId) {
      // Cannot set parent to self
      if (parentId === req.body._id) {
        return res.status(400).json({
          success: false,
          message: "Cannot set category as its own parent",
        });
      }

      const parent = await Category.findById(parentId);
      if (!parent) {
        return res.status(400).json({
          success: false,
          message: "Parent category not found",
        });
      }

      if (parent.status !== "Active") {
        return res.status(400).json({
          success: false,
          message: "Parent category must be active",
        });
      }

      // Enforce maximum 3-level category hierarchy: Root (L1) -> Subcategory (L2) -> Sub-subcategory (L3)
      if (parent.parentId) {
        const grandparent = await Category.findById(parent.parentId);
        if (grandparent && grandparent.parentId) {
          return res.status(400).json({
            success: false,
            message:
              "Maximum category depth is 3 levels (Root → Subcategory → Sub-subcategory). Cannot create a subcategory under a Level 3 category.",
          });
        }
      }

      // Inherit headerCategoryId from parent if not explicitly provided
      if (!finalHeaderCategoryId && parent.headerCategoryId) {
        finalHeaderCategoryId = parent.headerCategoryId.toString();
      }

      // If parent doesn't have headerCategoryId, subcategory cannot be created
      if (!finalHeaderCategoryId) {
        return res.status(400).json({
          success: false,
          message:
            "Parent category does not have a header category assigned. Please assign a header category to the parent category first.",
        });
      }
    }

    // Validate headerCategoryId (required for root categories)
    if (!finalHeaderCategoryId && !parentId) {
      return res.status(400).json({
        success: false,
        message: "Header category is required for root categories",
      });
    }

    // Validate headerCategory exists and is Published
    if (finalHeaderCategoryId) {
      const headerCategory = await HeaderCategory.findById(
        finalHeaderCategoryId
      );
      if (!headerCategory) {
        return res.status(400).json({
          success: false,
          message: "Header category not found",
        });
      }

      if (headerCategory.status !== "Published") {
        return res.status(400).json({
          success: false,
          message: "Header category must be Published",
        });
      }
    }

    // Auto-calculate order if not provided
    let finalOrder = order;
    if (finalOrder === undefined || finalOrder === null) {
      const lastCategory = await Category.findOne({
        parentId: parentId || null,
      })
        .sort({ order: -1 })
        .limit(1);
      finalOrder = lastCategory ? (lastCategory.order || 0) + 1 : 0;
    }

    const category = await Category.create({
      name: trimmedName,
      image,
      order: finalOrder,
      isBestseller: isBestseller || false,
      hasWarning: hasWarning || false,
      parentId: parentId || null,
      headerCategoryId: finalHeaderCategoryId || null,
      commissionRate: req.body.commissionRate || 0,
      status,
    });

    // Invalidate category caches
    cache.delete("customer-categories-list");
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(201).json({
      success: true,
      message: "Category created successfully",
      data: category,
    });
  }
);

/**
 * Get all categories
 */
export const getCategories = asyncHandler(
  async (req: Request, res: Response) => {
    const {
      search,
      sortBy = "order",
      sortOrder = "asc",
      parentId,
      includeChildren = "false",
      status,
      headerCategoryId,
      page,
      limit,
      pagination,
    } = req.query;

    const query: any = {};
    if (search && typeof search === "string" && search.trim()) {
      const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.name = { $regex: escapedSearch, $options: "i" };
    }
    if (parentId !== undefined) {
      if (parentId === "null" || parentId === null || parentId === "") {
        query.parentId = null;
      } else {
        query.parentId = parentId;
      }
    }
    if (status) {
      query.status = status;
    }
    if (headerCategoryId) {
      query.headerCategoryId = headerCategoryId;
    }

    const sort: any = {};
    sort[sortBy as string] = sortOrder === "desc" ? -1 : 1;

    // If includeChildren is true, build hierarchical structure (tree mode)
    if (includeChildren === "true") {
      const categories = await Category.find(query)
        .populate("parentId", "name")
        .populate("headerCategoryId", "name status")
        .sort(sort);

      // Count child categories for each category
      const categoriesWithCounts = await Promise.all(
        categories.map(async (category) => {
          const childrenCount = await Category.countDocuments({
            parentId: category._id,
          });
          const subcategoryCount = await SubCategory.countDocuments({
            category: category._id,
          });
          return {
            ...category.toObject(),
            childrenCount,
            totalSubcategories: childrenCount + subcategoryCount,
          };
        })
      );

      const buildTree = (pId: any = null): any[] => {
        return categoriesWithCounts
          .filter((cat) => {
            const catParentId = cat.parentId
              ? cat.parentId._id || cat.parentId
              : null;
            const parentIdStr = pId ? pId.toString() : null;
            const catParentIdStr = catParentId ? catParentId.toString() : null;
            return catParentIdStr === parentIdStr;
          })
          .map((cat) => ({
            ...cat,
            children: buildTree(cat._id),
          }));
      };

      const tree = buildTree();
      return res.status(200).json({
        success: true,
        message: "Categories fetched successfully",
        data: tree,
      });
    }

    // Flat list mode with optional server-side database pagination
    const isPaginated = pagination !== "false" && (page !== undefined || limit !== undefined);

    if (isPaginated) {
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.max(1, parseInt(limit as string, 10) || 10);
      const skip = (pageNum - 1) * limitNum;

      const total = await Category.countDocuments(query);
      const categories = await Category.find(query)
        .populate("parentId", "name")
        .populate("headerCategoryId", "name status")
        .sort(sort)
        .skip(skip)
        .limit(limitNum);

      const categoriesWithCounts = await Promise.all(
        categories.map(async (category) => {
          const childrenCount = await Category.countDocuments({
            parentId: category._id,
          });
          const subcategoryCount = await SubCategory.countDocuments({
            category: category._id,
          });
          return {
            ...category.toObject(),
            childrenCount,
            totalSubcategories: childrenCount + subcategoryCount,
          };
        })
      );

      return res.status(200).json({
        success: true,
        message: "Categories fetched successfully",
        data: categoriesWithCounts,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          pages: Math.ceil(total / limitNum),
        },
      });
    }

    const categories = await Category.find(query)
      .populate("parentId", "name")
      .populate("headerCategoryId", "name status")
      .sort(sort);

    const categoriesWithCounts = await Promise.all(
      categories.map(async (category) => {
        const childrenCount = await Category.countDocuments({
          parentId: category._id,
        });
        const subcategoryCount = await SubCategory.countDocuments({
          category: category._id,
        });
        return {
          ...category.toObject(),
          childrenCount,
          totalSubcategories: childrenCount + subcategoryCount,
        };
      })
    );

    return res.status(200).json({
      success: true,
      message: "Categories fetched successfully",
      data: categoriesWithCounts,
    });
  }
);

/**
 * Update category
 */
export const updateCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const updateData = req.body;

    const category = await Category.findById(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    if (updateData.name) {
      const trimmedName = updateData.name.trim();
      if (trimmedName.length < 2) {
        return res.status(400).json({
          success: false,
          message: "Category name must be at least 2 characters",
        });
      }
      const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const targetParentId =
        updateData.parentId !== undefined
          ? updateData.parentId
          : category.parentId;
      const duplicate = await Category.findOne({
        _id: { $ne: id },
        parentId: targetParentId || null,
        name: { $regex: new RegExp(`^${escapedName}$`, "i") },
      });
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: "A category with this name already exists at this level",
        });
      }
      updateData.name = trimmedName;
    }

    // Validate parent change if parentId is being updated
    if (updateData.parentId !== undefined) {
      const validation = await Category.validateParentChange(
        id,
        updateData.parentId
      );
      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          message: validation.error,
        });
      }

      // If parent is being set, inherit headerCategoryId from parent if not explicitly provided
      if (updateData.parentId && !updateData.headerCategoryId) {
        const parent = await Category.findById(updateData.parentId);
        if (parent && parent.headerCategoryId) {
          updateData.headerCategoryId = parent.headerCategoryId;
        }
      }
    }

    // Validate headerCategoryId if being updated
    if (updateData.headerCategoryId !== undefined) {
      // If category has children, they should inherit the same header category
      // But we allow the change - children will keep their current headerCategoryId
      // unless explicitly updated

      // Validate headerCategory exists and is Published
      if (updateData.headerCategoryId) {
        const headerCategory = await HeaderCategory.findById(
          updateData.headerCategoryId
        );
        if (!headerCategory) {
          return res.status(400).json({
            success: false,
            message: "Header category not found",
          });
        }

        if (headerCategory.status !== "Published") {
          return res.status(400).json({
            success: false,
            message: "Header category must be Published",
          });
        }
      } else {
        // If headerCategoryId is being set to null/empty, check if category has children
        const childrenCount = await Category.countDocuments({ parentId: id });
        if (childrenCount > 0) {
          return res.status(400).json({
            success: false,
            message:
              "Cannot remove header category from a category that has subcategories",
          });
        }
      }
    }

    // Update category
    const updatedCategory = await Category.findByIdAndUpdate(
      id,
      { ...updateData, updatedAt: new Date() },
      {
        new: true,
        runValidators: true,
      }
    )
      .populate("parentId", "name")
      .populate("headerCategoryId", "name status");

    // Invalidate category caches
    cache.delete("customer-categories-list");
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(200).json({
      success: true,
      message: "Category updated successfully",
      data: updatedCategory,
    });
  }
);

/**
 * Delete category
 */
export const deleteCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    // Check if category has child categories (using parentId)
    const childrenCount = await Category.countDocuments({ parentId: id });
    if (childrenCount > 0) {
      return res.status(400).json({
        success: false,
        message:
          "Cannot delete category with subcategories. Please delete or move subcategories first.",
      });
    }

    // Check if category has old-style subcategories (backward compatibility)
    const subcategoryCount = await SubCategory.countDocuments({ category: id });
    if (subcategoryCount > 0) {
      return res.status(400).json({
        success: false,
        message:
          "Cannot delete category with subcategories. Please delete or move subcategories first.",
      });
    }

    // Check if category has products
    const productCount = await Product.countDocuments({ category: id });
    if (productCount > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete category with products",
      });
    }

    const category = await Category.findByIdAndDelete(id);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // Invalidate category caches
    cache.delete("customer-categories-list");
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(200).json({
      success: true,
      message: "Category deleted successfully",
    });
  }
);

/**
 * Update category order
 */
export const updateCategoryOrder = asyncHandler(
  async (req: Request, res: Response) => {
    const { categories } = req.body; // Array of { id, order }

    if (!Array.isArray(categories)) {
      return res.status(400).json({
        success: false,
        message: "Categories array is required",
      });
    }

    const updatePromises = categories.map(
      ({ id, order }: { id: string; order: number }) =>
        Category.findByIdAndUpdate(
          id,
          { order, updatedAt: new Date() },
          { new: true }
        )
    );

    await Promise.all(updatePromises);

    return res.status(200).json({
      success: true,
      message: "Category order updated successfully",
    });
  }
);

/**
 * Toggle category status
 */
export const toggleCategoryStatus = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const { status, cascadeToChildren } = req.body;

    if (!["Active", "Inactive"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be Active or Inactive",
      });
    }

    const category = await Category.findById(id);
    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // Update category status
    category.status = status;
    await category.save();

    // Optionally cascade to children
    if (cascadeToChildren === true) {
      await Category.updateMany(
        { parentId: id },
        { status, updatedAt: new Date() }
      );
    }

    return res.status(200).json({
      success: true,
      message: `Category status updated to ${status}`,
      data: category,
    });
  }
);

/**
 * Bulk delete categories
 */
export const bulkDeleteCategories = asyncHandler(
  async (req: Request, res: Response) => {
    const { categoryIds } = req.body;

    if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Category IDs array is required",
      });
    }

    const results = {
      deleted: [] as string[],
      failed: [] as Array<{ id: string; reason: string }>,
    };

    for (const categoryId of categoryIds) {
      try {
        // Check for child categories
        const childrenCount = await Category.countDocuments({
          parentId: categoryId,
        });
        if (childrenCount > 0) {
          results.failed.push({
            id: categoryId,
            reason: "Category has child categories",
          });
          continue;
        }

        // Check for old-style subcategories
        const subcategoryCount = await SubCategory.countDocuments({
          category: categoryId,
        });
        if (subcategoryCount > 0) {
          results.failed.push({
            id: categoryId,
            reason: "Category has subcategories",
          });
          continue;
        }

        // Check for products
        const productCount = await Product.countDocuments({
          category: categoryId,
        });
        if (productCount > 0) {
          results.failed.push({
            id: categoryId,
            reason: "Category has associated products",
          });
          continue;
        }

        // Delete category
        const category = await Category.findByIdAndDelete(categoryId);
        if (category) {
          results.deleted.push(categoryId);
        } else {
          results.failed.push({
            id: categoryId,
            reason: "Category not found",
          });
        }
      } catch (error: any) {
        results.failed.push({
          id: categoryId,
          reason: error.message,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Bulk delete completed: ${results.deleted.length} deleted, ${results.failed.length} failed`,
      data: results,
    });
  }
);

// ==================== SubCategory Controllers ====================

/**
 * Create a new subcategory
 */
export const createSubCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const { name, category, image, order } = req.body;
    const trimmedName = (name || "").trim();

    if (!trimmedName || !category) {
      return res.status(400).json({
        success: false,
        message: "Subcategory name and category are required",
      });
    }

    if (trimmedName.length < 2) {
      return res.status(400).json({
        success: false,
        message: "Subcategory name must be at least 2 characters",
      });
    }

    // Check duplicate subcategory name under same category
    const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const existingSub = await SubCategory.findOne({
      category,
      name: { $regex: new RegExp(`^${escapedName}$`, "i") },
    });
    if (existingSub) {
      return res.status(400).json({
        success: false,
        message: "A subcategory with this name already exists in this category",
      });
    }

    const subcategory = await SubCategory.create({
      name: trimmedName,
      category,
      image,
      order: order || 0,
      commissionRate: req.body.commissionRate || 0,
    });

    // Update category subcategory count
    await Category.findByIdAndUpdate(category, {
      $inc: { totalSubcategories: 1 },
    });

    // Invalidate customer category caches so new subcategory appears immediately
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(201).json({
      success: true,
      message: "Subcategory created successfully",
      data: subcategory,
    });
  }
);

/**
 * Get all subcategories
 */
export const getSubCategories = asyncHandler(
  async (req: Request, res: Response) => {
    const {
      category,
      search,
      sortBy = "order",
      sortOrder = "asc",
      page,
      limit,
      pagination,
    } = req.query;

    const querySub: any = {};
    const queryCat: any = {};

    // Get root categories to resolve category names
    const rootCats = await Category.find({ parentId: null })
      .select("_id name slug image")
      .lean();
    const rootCatMap = new Map(rootCats.map((c: any) => [c._id.toString(), c]));
    const rootCatIds = rootCats.map((c: any) => c._id);

    if (category) {
      querySub.category = category;
      queryCat.parentId = category;
    } else {
      queryCat.parentId = { $in: rootCatIds };
    }

    if (search && typeof search === "string" && search.trim()) {
      const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      querySub.name = { $regex: escapedSearch, $options: "i" };
      queryCat.name = { $regex: escapedSearch, $options: "i" };
    }

    const [subcategoriesFromSub, subcategoriesFromCat] = await Promise.all([
      SubCategory.find(querySub).populate("category", "name image").lean(),
      Category.find(queryCat).populate("parentId", "name slug image").lean(),
    ]);

    const mappedSub = subcategoriesFromSub.map((sub: any) => ({
      ...sub,
      _id: sub._id.toString(),
      id: sub._id.toString(),
      isNewModel: false,
    }));

    const mappedCat = subcategoriesFromCat.map((cat: any) => {
      const parent = cat.parentId || rootCatMap.get(cat.parentId?.toString());
      return {
        ...cat,
        _id: cat._id.toString(),
        id: cat._id.toString(),
        category: parent ? { _id: parent._id.toString(), name: parent.name, image: parent.image } : null,
        isNewModel: true,
      };
    });

    const combinedMap = new Map<string, any>();
    for (const item of mappedSub) combinedMap.set(item._id, item);
    for (const item of mappedCat) combinedMap.set(item._id, item);
    const combined = Array.from(combinedMap.values());

    // Product counts
    const allIds = combined.map((s) => s._id);
    const objectIds = allIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const productCountAgg = await Product.aggregate([
      {
        $match: {
          $or: [
            { subcategory: { $in: objectIds } },
            { category: { $in: objectIds } },
          ],
        },
      },
      {
        $group: {
          _id: { $ifNull: ["$subcategory", "$category"] },
          count: { $sum: 1 },
        },
      },
    ]);

    const productCountMap = new Map<string, number>(
      productCountAgg.map((r: any) => [r._id?.toString(), r.count])
    );

    combined.forEach((sub) => {
      sub.totalProduct = productCountMap.get(sub._id) ?? 0;
    });

    // Sorting
    const sortField = sortBy as string;
    const sortDir = sortOrder === "desc" ? -1 : 1;
    combined.sort((a, b) => {
      let valA: any = a[sortField];
      let valB: any = b[sortField];
      if (sortField === "category") {
        valA = a.category?.name || "";
        valB = b.category?.name || "";
      }
      if (typeof valA === "string" && typeof valB === "string") {
        return valA.localeCompare(valB) * sortDir;
      }
      return (valA > valB ? 1 : valA < valB ? -1 : 0) * sortDir;
    });

    const isPaginated = pagination !== "false" && (page !== undefined || limit !== undefined);

    if (isPaginated) {
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.max(1, parseInt(limit as string, 10) || 10);
      const skip = (pageNum - 1) * limitNum;
      const total = combined.length;
      const data = combined.slice(skip, skip + limitNum);

      return res.status(200).json({
        success: true,
        message: "Subcategories fetched successfully",
        data,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          pages: Math.ceil(total / limitNum),
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Subcategories fetched successfully",
      data: combined,
    });
  }
);

/**
 * Update subcategory
 */
export const updateSubCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const updateData = { ...req.body };

    let currentSub: any = await SubCategory.findById(id);
    let isCategoryModel = false;
    if (!currentSub) {
      currentSub = await Category.findOne({ _id: id, parentId: { $ne: null } });
      if (currentSub) isCategoryModel = true;
    }

    if (!currentSub) {
      return res.status(404).json({
        success: false,
        message: "Subcategory not found",
      });
    }

    if (updateData.name) {
      const trimmedName = updateData.name.trim();
      if (trimmedName.length < 2) {
        return res.status(400).json({
          success: false,
          message: "Subcategory name must be at least 2 characters",
        });
      }
      const targetCategory = updateData.category || (isCategoryModel ? currentSub.parentId : currentSub.category);
      if (targetCategory) {
        const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const duplicate = isCategoryModel
          ? await Category.findOne({
              _id: { $ne: id },
              parentId: targetCategory,
              name: { $regex: new RegExp(`^${escapedName}$`, "i") },
            })
          : await SubCategory.findOne({
              _id: { $ne: id },
              category: targetCategory,
              name: { $regex: new RegExp(`^${escapedName}$`, "i") },
            });
        if (duplicate) {
          return res.status(400).json({
            success: false,
            message: "A subcategory with this name already exists in this category",
          });
        }
      }
      updateData.name = trimmedName;
    }

    let subcategory: any;
    if (isCategoryModel) {
      if (updateData.category) {
        updateData.parentId = updateData.category;
        delete updateData.category;
      }
      subcategory = await Category.findByIdAndUpdate(id, updateData, {
        new: true,
        runValidators: true,
      }).populate("parentId", "name");
    } else {
      subcategory = await SubCategory.findByIdAndUpdate(id, updateData, {
        new: true,
        runValidators: true,
      }).populate("category", "name");
    }

    // Invalidate customer category caches so updated subcategory appears immediately
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(200).json({
      success: true,
      message: "Subcategory updated successfully",
      data: subcategory,
    });
  }
);

/**
 * Delete subcategory
 */
export const deleteSubCategory = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    // Check if subcategory has products
    const productCount = await Product.countDocuments({
      $or: [{ subcategory: id }, { category: id }],
    });
    if (productCount > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete subcategory with products",
      });
    }

    let subcategory: any = await SubCategory.findByIdAndDelete(id);
    let isCategoryModel = false;
    if (!subcategory) {
      subcategory = await Category.findOneAndDelete({ _id: id, parentId: { $ne: null } });
      if (subcategory) isCategoryModel = true;
    }

    if (!subcategory) {
      return res.status(404).json({
        success: false,
        message: "Subcategory not found",
      });
    }

    // Update category subcategory count
    const parentId = isCategoryModel ? subcategory.parentId : subcategory.category;
    if (parentId) {
      await Category.findByIdAndUpdate(parentId, {
        $inc: { totalSubcategories: -1 },
      });
    }

    // Invalidate customer category caches
    cache.delete("customer-categories-tree");
    cache.invalidatePattern(/^customer-category-/);

    return res.status(200).json({
      success: true,
      message: "Subcategory deleted successfully",
    });
  }
);

// ==================== Brand Controllers ====================

/**
 * Create a new brand
 */
export const createBrand = asyncHandler(async (req: Request, res: Response) => {
  const { name, image } = req.body;
  const trimmedName = (name || "").trim();

  if (!trimmedName) {
    return res.status(400).json({
      success: false,
      message: "Brand name is required",
    });
  }

  if (trimmedName.length < 2) {
    return res.status(400).json({
      success: false,
      message: "Brand name must be at least 2 characters",
    });
  }

  // Check for duplicate brand name (case-insensitive)
  const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const existingBrand = await Brand.findOne({
    name: { $regex: new RegExp(`^${escapedName}$`, "i") },
  });

  if (existingBrand) {
    return res.status(400).json({
      success: false,
      message: "A brand with this name already exists",
    });
  }

  const brand = await Brand.create({ name: trimmedName, image });

  return res.status(201).json({
    success: true,
    message: "Brand created successfully",
    data: brand,
  });
});

/**
 * Get all brands
 */
export const getBrands = asyncHandler(async (req: Request, res: Response) => {
  const {
    search,
    page,
    limit,
    sortBy = "name",
    sortOrder = "asc",
    pagination,
  } = req.query;

  const query: any = {};
  if (search && typeof search === "string" && search.trim()) {
    const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.name = { $regex: escapedSearch, $options: "i" };
  }

  const sort: any = {};
  sort[sortBy as string] = sortOrder === "desc" ? -1 : 1;

  const isPaginated = pagination !== "false" && (page !== undefined || limit !== undefined);

  if (isPaginated) {
    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit as string, 10) || 10);
    const skip = (pageNum - 1) * limitNum;

    const total = await Brand.countDocuments(query);
    const brands = await Brand.find(query).sort(sort).skip(skip).limit(limitNum);

    return res.status(200).json({
      success: true,
      message: "Brands fetched successfully",
      data: brands,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    });
  }

  const brands = await Brand.find(query).sort(sort);

  return res.status(200).json({
    success: true,
    message: "Brands fetched successfully",
    data: brands,
  });
});

/**
 * Update brand
 */
export const updateBrand = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const updateData = { ...req.body };

  if (updateData.name) {
    const trimmedName = updateData.name.trim();
    if (trimmedName.length < 2) {
      return res.status(400).json({
        success: false,
        message: "Brand name must be at least 2 characters",
      });
    }

    const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const existingBrand = await Brand.findOne({
      _id: { $ne: id },
      name: { $regex: new RegExp(`^${escapedName}$`, "i") },
    });

    if (existingBrand) {
      return res.status(400).json({
        success: false,
        message: "A brand with this name already exists",
      });
    }

    updateData.name = trimmedName;
  }

  const brand = await Brand.findByIdAndUpdate(id, updateData, {
    new: true,
    runValidators: true,
  });

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: "Brand not found",
    });
  }

  return res.status(200).json({
    success: true,
    message: "Brand updated successfully",
    data: brand,
  });
});

/**
 * Delete brand
 */
export const deleteBrand = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;

  // Check if brand has products
  const productCount = await Product.countDocuments({ brand: id });
  if (productCount > 0) {
    return res.status(400).json({
      success: false,
      message: "Cannot delete brand because it is associated with active products",
    });
  }

  const brand = await Brand.findByIdAndDelete(id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: "Brand not found",
    });
  }

  return res.status(200).json({
    success: true,
    message: "Brand deleted successfully",
  });
});

// ==================== Product Controllers ====================

/**
 * Create a new product
 */
export const createProduct = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const productData = { ...req.body };
      productData.isShopByStoreOnly = productData.isShopByStoreOnly === true || productData.isShopByStoreOnly === "true" || productData.isShopByStoreOnly === "Yes";
      if (productData.isShopByStoreOnly && !productData.category) delete productData.category;

      if (!productData.seller) {
        return res.status(400).json({ success: false, message: "Select the seller/store responsible for this product and pickup location" });
      }

      if (productData.shippingWeightKg !== undefined) {
        const weight = normalizeShippingWeight(productData.shippingWeightKg);
        if (weight === "INVALID") return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_MESSAGE });
        if (weight === null) delete productData.shippingWeightKg; else productData.shippingWeightKg = weight;
      }
      // Every new product needs a shipping weight (delivery partners book by weight).
      if (productData.shippingWeightKg === undefined) {
        return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_REQUIRED_MESSAGE });
      }

      // Map variations: Ensure 'title' from frontend is mapped to 'value' expected by Schema
      if (productData.variations && Array.isArray(productData.variations)) {
        productData.variations = productData.variations.map((v: any) => ({
          ...v,
          value: v.value || v.title,
          name: v.name || "Variation",
          discPrice: v.discPrice || 0,
          status: v.status || "Available",
        }));
      }

      // If price/discPrice/stock not provided directly, derive from variations
      if (
        (productData.price === undefined || productData.price === null || productData.price === "") &&
        productData.variations &&
        productData.variations.length > 0
      ) {
        productData.price = Number(productData.variations[0].price) || 0;
        productData.discPrice =
          productData.variations[0].discPrice !== undefined
            ? Number(productData.variations[0].discPrice)
            : productData.price;
        if (!productData.compareAtPrice && productData.variations[0].price) {
          productData.compareAtPrice = Number(productData.variations[0].price) || 0;
        }
        if (
          productData.compareAtPrice &&
          productData.discPrice &&
          productData.compareAtPrice > productData.discPrice
        ) {
          productData.discount = Math.round(
            ((productData.compareAtPrice - productData.discPrice) /
              productData.compareAtPrice) *
              100
          );
        }
        if (productData.stock === undefined || productData.stock === null || productData.stock === "") {
          productData.stock = productData.variations.reduce(
            (acc: number, curr: any) => acc + (parseInt(curr.stock) || 0),
            0
          );
        }
      }

      // Clean up empty optional strings so Mongoose doesn't fail with CastError
      if (!productData.headerCategoryId) delete productData.headerCategoryId;
      if (!productData.subcategory) delete productData.subcategory;
      if (!productData.subSubCategory) delete productData.subSubCategory;
      if (!productData.brand) delete productData.brand;
      if (!productData.tax) delete productData.tax;
      if (!productData.shopId) delete productData.shopId;

      if (
        !productData.productName ||
        (!productData.isShopByStoreOnly && !productData.category) ||
        productData.price === undefined ||
        productData.price === null
      ) {
        return res.status(400).json({
          success: false,
          message: "Product name, category, and price are required",
        });
      }

      // Verify seller exists (if passed explicitly or set above)
      const seller = await Seller.findById(productData.seller);
      if (!seller) {
        return res.status(404).json({
          success: false,
          message: "Seller not found",
        });
      }

      // Handle Homemade / Artisan flags
      if (productData.isHomemade !== undefined) {
        productData.isHomemade = productData.isHomemade === true || productData.isHomemade === "true" || productData.isHomemade === "Yes";
        if (productData.isHomemade && !productData.homemadeCategory && productData.category) {
          productData.homemadeCategory = productData.category.toString();
        }
      }

      // All products are published automatically without approval
      productData.status = "Active";
      productData.publish = productData.publish === undefined ? true : productData.publish === true || productData.publish === "true";
      productData.requiresApproval = false;
      // A store without pickup details cannot publish: the product is kept, but hidden.
      const savedHidden = productData.publish && !(await sellerHasPickupDetails(productData.seller));
      if (savedHidden) productData.publish = false;

      const product = await Product.create(productData);

      // Create inventory record
      try {
        await Inventory.create({
          product: product._id,
          seller: productData.seller,
          currentStock: Number(productData.stock) || 0,
          availableStock: Number(productData.stock) || 0,
        });
      } catch (invError) {
        // If inventory creation fails, delete the product to maintain consistency
        await Product.findByIdAndDelete(product._id);
        throw new Error(
          "Failed to create inventory: " + (invError as Error).message
        );
      }

      return res.status(201).json({
        success: true,
        message: savedHidden ? `Product created. ${ADMIN_SAVED_HIDDEN_NOTE}` : "Product created successfully",
        ...(savedHidden ? { savedHidden: true } : {}),
        data: product,
      });
    } catch (error: any) {
      // Handle Mongoose validation errors
      if (error.name === "ValidationError") {
        const messages = Object.values(error.errors).map(
          (val: any) => val.message
        );
        return res.status(400).json({
          success: false,
          message: messages.join(", "),
        });
      }
      // Handle CastError (invalid ObjectId, etc)
      if (error.name === "CastError") {
        return res.status(400).json({
          success: false,
          message: `Invalid value for ${error.path}: ${error.value}`,
        });
      }

      // Log internal server error
      console.error("Error creating product:", error);
      let userMessage = error.message || "Failed to create product. Please try again.";
      if (userMessage.includes("Can't extract geo keys") || userMessage.includes("Point must be an array")) {
        userMessage = "Invalid store location configuration. Default coordinates applied, please try again.";
      }

      return res.status(500).json({
        success: false,
        message: userMessage,
      });
    }
  }
);

/**
 * Get all products
 * Returns all products regardless of status (no approval workflow)
 * Use status query param to filter by specific status if needed
 */
export const getProducts = asyncHandler(async (req: Request, res: Response) => {
  const {
    page = 1,
    limit = 10,
    search,
    category,
    subcategory,
    brand,
    seller,
    status,
    publish,
  } = req.query;

  const query: any = {};

  if (search) {
    query.$or = [
      { productName: { $regex: search as string, $options: "i" } },
      { sku: { $regex: search as string, $options: "i" } },
    ];
  }
  if (category) query.category = category;
  if (subcategory) query.subcategory = subcategory;
  if (brand) query.brand = brand;
  if (seller) query.seller = seller;

  // Only filter by status if explicitly provided
  // All products show by default (no approval workflow)
  if (status) {
    query.status = status;
  }

  if (publish !== undefined) query.publish = publish === "true";

  const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

  const [products, total] = await Promise.all([
    Product.find(query)
      .populate("category", "name")
      .populate("subcategory", "name")
      .populate("brand", "name")
      .populate("seller", "sellerName storeName")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit as string)),
    Product.countDocuments(query),
  ]);

  return res.status(200).json({
    success: true,
    message: "Products fetched successfully",
    data: products,
    pagination: {
      page: parseInt(page as string),
      limit: parseInt(limit as string),
      total,
      pages: Math.ceil(total / parseInt(limit as string)),
    },
  });
});

/**
 * Get product by ID
 */
export const getProductById = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const product = await Product.findById(id)
      .populate("category", "name")
      .populate("subcategory", "name")
      .populate("brand", "name")
      .populate("seller", "sellerName storeName")
      .populate("approvedBy", "firstName lastName");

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
    const { id } = req.params;
    const updateData = { ...req.body };
    if (updateData.isShopByStoreOnly !== undefined) {
      updateData.isShopByStoreOnly = updateData.isShopByStoreOnly === true || updateData.isShopByStoreOnly === "true" || updateData.isShopByStoreOnly === "Yes";
    }
    if (updateData.category === "") updateData.category = null;

    // Clean up empty optional ID strings so Mongoose doesn't try to cast "" to ObjectId
    if (updateData.headerCategoryId === "") updateData.headerCategoryId = null;
    if (updateData.subcategory === "") updateData.subcategory = null;
    if (updateData.subSubCategory === "") updateData.subSubCategory = null;
    if (updateData.brand === "") updateData.brand = null;
    if (updateData.tax === "") updateData.tax = null;
    if (updateData.shopId === "") updateData.shopId = null;

    if (updateData.shippingWeightKg !== undefined) {
      const weight = normalizeShippingWeight(updateData.shippingWeightKg);
      if (weight === "INVALID") return res.status(400).json({ success: false, message: SHIPPING_WEIGHT_MESSAGE });
      // A blank weight leaves the saved one unchanged (it can no longer be removed).
      if (weight === null) delete updateData.shippingWeightKg; else updateData.shippingWeightKg = weight;
    }

    // Handle variations & pricing if provided
    if (updateData.variations && Array.isArray(updateData.variations)) {
      updateData.variations = updateData.variations.map((v: any) => ({
        ...v,
        value: v.value || v.title,
        name: v.name || "Variation",
        discPrice: v.discPrice || 0,
        status: v.status || "Available",
      }));

      if (
        (updateData.price === undefined || updateData.price === null || updateData.price === "") &&
        updateData.variations.length > 0
      ) {
        updateData.price = Number(updateData.variations[0].price) || 0;
        updateData.discPrice =
          updateData.variations[0].discPrice !== undefined
            ? Number(updateData.variations[0].discPrice)
            : updateData.price;
        if (updateData.stock === undefined || updateData.stock === null || updateData.stock === "") {
          updateData.stock = updateData.variations.reduce(
            (acc: number, curr: any) => acc + (parseInt(curr.stock) || 0),
            0
          );
        }
      }
    }

    // Handle Homemade / Artisan flags
    if (updateData.isHomemade !== undefined) {
      updateData.isHomemade = updateData.isHomemade === true || updateData.isHomemade === "true" || updateData.isHomemade === "Yes";
      if (updateData.isHomemade && !updateData.homemadeCategory && updateData.category) {
        updateData.homemadeCategory = updateData.category.toString();
      }
    }

    const product = await Product.findById(id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found" });
    if (updateData.expectedVersion !== undefined && Number(updateData.expectedVersion) !== product.__v) {
      return res.status(409).json({ success: false, message: "Product stock or details changed. Reload before saving." });
    }
    delete updateData.expectedVersion;
    delete updateData._id;
    delete updateData.__v;
    delete updateData.createdAt;
    // Publishing (or moving a live product to another store) needs that store's pickup details.
    const targetSeller = updateData.seller ?? product.seller;
    const becomesLive = "publish" in updateData ? wantsPublish(updateData.publish) && !product.publish : false;
    const movesLive = updateData.seller !== undefined && String(updateData.seller) !== String(product.seller)
      && ("publish" in updateData ? wantsPublish(updateData.publish) : product.publish);
    let keptHidden = false;
    if ((becomesLive || movesLive) && !(await sellerHasPickupDetails(targetSeller))) {
      updateData.publish = false;
      keptHidden = true;
    }
    Object.assign(product, updateData);
    await product.save();
    await product.populate("category subcategory brand seller");

    // Update inventory if stock changed
    if (updateData.stock !== undefined) {
      await Inventory.findOneAndUpdate(
        { product: id },
        {
          currentStock: updateData.stock,
          availableStock: updateData.stock,
        }
      );
    }

    return res.status(200).json({
      success: true,
      message: keptHidden ? `Product updated. ${ADMIN_SAVED_HIDDEN_NOTE}` : "Product updated successfully",
      data: product,
      ...(keptHidden ? { savedHidden: true } : {}),
    });
  }
);

/**
 * Delete product
 */
export const deleteProduct = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const product = await Product.findByIdAndDelete(id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    // Delete inventory record
    await Inventory.findOneAndDelete({ product: id });

    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });
  }
);

/**
 * Approve/reject product request
 */
export const approveProductRequest = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const { status, rejectionReason } = req.body;

    if (!["Active", "Rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be Active or Rejected",
      });
    }

    const updateData: any = {
      status,
      approvedBy: req.user?.userId,
      approvedAt: new Date(),
    };

    if (status === "Rejected" && rejectionReason) {
      updateData.rejectionReason = rejectionReason;
    }

    const product = await Product.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    })
      .populate("category", "name")
      .populate("subcategory", "name")
      .populate("brand", "name")
      .populate("seller", "sellerName storeName");

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: `Product ${status === "Active" ? "approved" : "rejected"
        } successfully`,
      data: product,
    });
  }
);

/**
 * Bulk import products
 */
export const bulkImportProducts = asyncHandler(
  async (req: Request, res: Response) => {
    const { products } = req.body; // Array of product objects

    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Products array is required",
      });
    }

    const results = {
      success: 0,
      failed: 0,
      errors: [] as any[],
    };

    for (let i = 0; i < products.length; i++) {
      try {
        const productData = products[i];

        // Validate required fields
        if (
          !productData.productName ||
          (!productData.isShopByStoreOnly && !productData.category) ||
          !productData.seller ||
          !productData.price
        ) {
          results.failed++;
          results.errors.push({
            index: i,
            error: "Missing required fields",
          });
          continue;
        }

        // Verify seller exists
        const seller = await Seller.findById(productData.seller);
        if (!seller) {
          results.failed++;
          results.errors.push({
            index: i,
            error: "Seller not found",
          });
          continue;
        }

        if (productData.shippingWeightKg !== undefined) {
          const weight = normalizeShippingWeight(productData.shippingWeightKg);
          if (weight === "INVALID") {
            results.failed++;
            results.errors.push({ index: i, error: SHIPPING_WEIGHT_MESSAGE });
            continue;
          }
          if (weight === null) delete productData.shippingWeightKg; else productData.shippingWeightKg = weight;
        }
        if (productData.shippingWeightKg === undefined) {
          results.failed++;
          results.errors.push({ index: i, error: SHIPPING_WEIGHT_REQUIRED_MESSAGE });
          continue;
        }

        // All products are published automatically without approval
        productData.status = "Active";
        productData.publish = productData.publish === undefined ? true : productData.publish === true || productData.publish === "true";
        // Hidden while the store has no pickup details.
        if (productData.publish && !(await sellerHasPickupDetails(productData.seller))) productData.publish = false;
        productData.requiresApproval = false;

        const product = await Product.create(productData);

        // Create inventory record
        await Inventory.create({
          product: product._id,
          seller: productData.seller,
          currentStock: productData.stock || 0,
          availableStock: productData.stock || 0,
        });

        results.success++;
      } catch (error: any) {
        results.failed++;
        results.errors.push({
          index: i,
          error: error.message,
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Bulk import completed: ${results.success} succeeded, ${results.failed} failed`,
      data: results,
    });
  }
);

/**
 * Bulk update products
 */
export const bulkUpdateProducts = asyncHandler(
  async (req: Request, res: Response) => {
    const { productIds, updateData } = req.body;

    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Product IDs array is required",
      });
    }

    if (!updateData || Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Update data is required",
      });
    }

    const result = await Product.updateMany(
      { _id: { $in: productIds } },
      { $set: updateData }
    );

    // Update inventory if stock is being updated
    if (updateData.stock !== undefined) {
      await Inventory.updateMany(
        { product: { $in: productIds } },
        {
          currentStock: updateData.stock,
          availableStock: updateData.stock,
        }
      );
    }

    return res.status(200).json({
      success: true,
      message: `${result.modifiedCount} products updated successfully`,
      data: {
        matched: result.matchedCount,
        modified: result.modifiedCount,
      },
    });
  }
);

/**
 * Update product display order (for featured lists etc)
 */
export const updateProductOrder = asyncHandler(
  async (req: Request, res: Response) => {
    const { products } = req.body; // Array of { id, order }

    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Products array is required",
      });
    }

    const updates = products.map(({ id, order }) =>
      Product.findByIdAndUpdate(id, { order })
    );

    await Promise.all(updates);

    return res.status(200).json({
      success: true,
      message: "Product order updated successfully",
    });
  }
);
