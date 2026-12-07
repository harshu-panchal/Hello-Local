import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Product from "../models/Product";
import { reserveOne, outOfStockMessage, notEnoughStockMessage, StockError } from "../services/stockService";

/** Stock refusals name the product (never an internal id) and say what to do. */

const query = (value: any) => ({ session: () => Promise.resolve(value) });
const optionId = new mongoose.Types.ObjectId();
const bracelet = (variations: any[], extra: any = {}) => ({ _id: new mongoose.Types.ObjectId(), productName: "Money magnet Bracelet", status: "Active", publish: true, variations, ...extra });

test("message wording", () => {
  assert.equal(outOfStockMessage("Money magnet Bracelet"), 'Sorry, "Money magnet Bracelet" is out of stock. Please remove it to continue.');
  assert.equal(outOfStockMessage("Atta", "5 kg"), 'Sorry, "Atta" (5 kg) is out of stock. Please remove it to continue.');
  assert.equal(notEnoughStockMessage("Atta", 0, "5 kg"), 'Sorry, "Atta" (5 kg) is out of stock. Please remove it to continue.', "0 left = out of stock");
  assert.equal(notEnoughStockMessage("Atta", 2), 'Only 2 left of "Atta". Please reduce the quantity to 2 to continue.');
});

test("the screenshot case: single option with 0 stock -> out of stock, no internal id", async t => {
  t.mock.method(Product, "findById", () => query(bracelet([{ _id: optionId, value: "Default", stock: 0, status: "Available" }])));
  const error: any = await reserveOne({ productId: "x", quantity: 1, variation: String(optionId) }).catch(e => e);
  assert.ok(error instanceof StockError);
  assert.equal(error.message, 'Sorry, "Money magnet Bracelet" is out of stock. Please remove it to continue.');
  assert.doesNotMatch(error.message, new RegExp(String(optionId)), "the option id is never shown");
});

test("several options: the option's own name is shown; partial stock asks to reduce the quantity", async t => {
  const options = [{ _id: optionId, value: "Gold", stock: 2, status: "Available" }, { _id: new mongoose.Types.ObjectId(), value: "Silver", stock: 9, status: "Available" }];
  t.mock.method(Product, "findById", () => query(bracelet(options)));
  const short: any = await reserveOne({ productId: "x", quantity: 3, variation: String(optionId) }).catch(e => e);
  assert.equal(short.message, 'Only 2 left of "Money magnet Bracelet" (Gold). Please reduce the quantity to 2 to continue.');
  options[0].status = "Sold out";
  const soldOut: any = await reserveOne({ productId: "x", quantity: 1, variation: String(optionId) }).catch(e => e);
  assert.equal(soldOut.message, 'Sorry, "Money magnet Bracelet" (Gold) is out of stock. Please remove it to continue.');
  const unknown: any = await reserveOne({ productId: "x", quantity: 1, variation: String(new mongoose.Types.ObjectId()) }).catch(e => e);
  assert.equal(unknown.message, 'The option you chose for "Money magnet Bracelet" is no longer available. Please remove it and add it again.');
});

test("simple product without options: same friendly wording", async t => {
  t.mock.method(Product, "findById", () => query(bracelet([], { stock: 0 })));
  t.mock.method(Product, "findOneAndUpdate", async () => null);
  const error: any = await reserveOne({ productId: "x", quantity: 1 }).catch(e => e);
  assert.equal(error.message, 'Sorry, "Money magnet Bracelet" is out of stock. Please remove it to continue.');
});
