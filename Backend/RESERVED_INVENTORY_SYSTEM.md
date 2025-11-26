# Reserved Inventory System for OMGeees

## Overview
This system manages inventory allocation between online and in-store orders with proper stock reservation and tracking.

## Key Features

### 1. **Online Orders - Stock Reservation**
- When a customer places an **online order**, stock is **RESERVED** (held in database)
- Reserved stock is tracked in `product_reserved` column
- Physical stock (`product_totalstock`) is NOT deducted yet
- This ensures inventory is held for the customer until they cancel or complete

### 2. **In-Store Orders - Immediate Deduction**
- When a **cashier creates an in-store order**, stock is **IMMEDIATELY DEDUCTED**
- Stock goes from `product_totalstock` → `product_totalsold`
- No reservation period - it's a direct transaction

### 3. **Order Cancellation - Release Reserved Stock**
- When an **online order is cancelled**:
  - Reserved stock is **RELEASED** back to inventory
  - `product_reserved` is decremented
  - `product_totalstock` remains unchanged (was never deducted)
- When an **in-store order is cancelled**:
  - No stock adjustment (stock already accounted for)

### 4. **Order Completion - Allocate Permanently**
- When an **online order is completed**:
  - Reserved stock is RELEASED: `product_reserved -= quantity`
  - Stock is DEDUCTED: `product_totalstock -= quantity`
  - Sold count increases: `product_totalsold += quantity`
  - Result: Stock moves from reserved → sold
  
- When an **in-store order is completed**:
  - Stock is already deducted (no change needed)
  - Or if marked completed after creation, deduction happens

## Database Schema

```sql
-- Add this column if it doesn't exist:
ALTER TABLE product 
ADD COLUMN product_reserved INT DEFAULT 0 AFTER product_totalstock;
```

**Stock Columns:**
- `product_totalstock` - Available physical inventory
- `product_reserved` - Quantity held for pending online orders
- `product_totalsold` - Quantity sold/allocated to customers

**Formula:**
```
Available for sale = product_totalstock - product_reserved
```

## API Flow

### Online Order Creation: `POST /online-order`
```
1. Insert order into database
2. Insert order items
3. For each item: product_reserved += quantity
4. Return success
```

### In-Store Order Creation: `POST /add-order`
```
1. Insert order into database
2. Insert order items
3. If status = 'completed':
   - For each item: product_totalstock -= quantity
   - For each item: product_totalsold += quantity
4. Return success
```

### Order Status Update: `PUT /order/:orderId/status`
```
If status = 'cancelled' AND order_type = 'online':
  - For each item: product_reserved -= quantity
  - Log: Stock released

If status = 'completed':
  - If order_type = 'online':
    - For each item: product_reserved -= quantity
    - For each item: product_totalstock -= quantity
    - For each item: product_totalsold += quantity
  - If order_type = 'in-store':
    - For each item: product_totalstock -= quantity
    - For each item: product_totalsold += quantity
```

## Setup Instructions

1. **Run migration script** to add `product_reserved` column:
   ```bash
   node add-reserved-column.js
   ```

2. **Restart backend server** to use new code

3. **Test the flow:**
   - Create online order → Check reserved stock increases
   - Cancel online order → Check reserved stock decreases
   - Complete online order → Check stock deducted permanently
   - Create in-store order → Check stock deducted immediately

## Inventory Display

When showing available stock to customers:
```javascript
availableStock = product_totalstock - product_reserved;
```

This ensures customers can't purchase more than what's truly available after accounting for pending online orders.

## Example Scenario

**Starting point:** Widget has 100 stock
- `product_totalstock = 100`
- `product_reserved = 0`
- `product_totalsold = 0`
- Available = 100

**Customer A orders 20 online:**
- `product_totalstock = 100` (unchanged)
- `product_reserved = 20` (reserved)
- `product_totalsold = 0` (unchanged)
- Available = 80

**Cashier sells 30 in-store:**
- `product_totalstock = 70` (deducted immediately)
- `product_reserved = 20` (unchanged)
- `product_totalsold = 30` (added)
- Available = 50

**Customer A cancels order:**
- `product_totalstock = 70` (unchanged)
- `product_reserved = 0` (released)
- `product_totalsold = 30` (unchanged)
- Available = 70

**New customer B orders 15 online:**
- `product_totalstock = 70` (unchanged)
- `product_reserved = 15` (reserved)
- `product_totalsold = 30` (unchanged)
- Available = 55

**Customer B completes order:**
- `product_totalstock = 55` (deducted from reserved)
- `product_reserved = 0` (released from reserved)
- `product_totalsold = 45` (added)
- Available = 55

**Final: 30 (cashier) + 15 (customer B) = 45 sold, 55 remaining**
