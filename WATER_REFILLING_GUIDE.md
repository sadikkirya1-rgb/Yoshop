# YoShop Water Refilling Mode

Water Refilling Mode adds station-specific records to the normal YoShop POS. It keeps checkout, customers, products, taxes, and inventory in the existing POS while adding container/deposit tracking, delivery tracking, station-stock adjustments, and production/quality notes.

## Set up the station

1. Sign in as the shop administrator and open **Settings**.
2. Enable **Water Refilling Mode** and save. This mode cannot be combined with Service Mode or Pharmacy Mode.
3. Add sellable products and supplies in **Products** / **Main Stock**, such as a 20 L refill, empty containers, caps, filters, or a delivery charge. Set the normal sale price, tax, and stock settings that apply to the business.
4. Add regular customers in **Customers**. Linking container and delivery records to a customer makes the station ledger more useful.
5. Open **Water Station**. The **Overview** shows summary cards and quick actions. The **Station stock** tab reads the same quantities as **Main Stock**. Select **Add stock adjustment**, choose an existing inventory item, and enter a positive quantity for stock received or a negative quantity for usage, breakage, or another reduction. To create a new item, use **Open Main Stock**.

## Record a refill sale

1. Open **Water Station** and choose **Start refill sale**, or open **Shop** directly.
2. Add the refill product(s) to the POS order and select the customer if applicable.
3. Choose **Checkout**. In the payment window, enter litres sold and containers issued/returned. These fields are optional for ordinary sales.
4. For a delivery, enable **This sale needs delivery** and enter the address and driver/rider. The sale and its delivery entry will use the POS invoice reference.
5. Complete payment as usual. The sale remains a normal YoShop transaction; the water activity record is additional reporting data.

The checkout fields update the container-out balance for the sale's selected customer. Use the separate **Container movement & deposits** form for later returns, lost containers, or deposits/refunds not recorded during checkout. Do not enter the same movement in both places, or it will be counted twice.

## Run deliveries

- For a POS sale, use the delivery fields during checkout; its delivery appears in the **Deliveries** and **Activity** tabs.
- For a delivery not tied to a POS sale, use **Delivery tracking**. Link a customer, enter an address, and save it.
- Change the delivery status in the **Deliveries** tab as it moves from **Pending** to **Out for delivery** and then **Delivered**. Cancelled deliveries are excluded from the open-delivery count.

Use either the checkout delivery fields or the standalone form for one delivery, not both, to avoid duplicate delivery entries.

## Track containers, stock, and production

- **Container movement & deposits:** choose the customer and enter issued, returned, or lost container counts and any deposit charged/refunded. Save only non-zero records.
- **Station stock:** uses Main Stock as its source of truth. Adjustments update the same item quantities and inventory history used by POS sales, purchases, and the main stock reports. Avoid creating a second item for the same supply. Older separate-ledger adjustments remain in Activity for reference; verify the actual count and set the opening quantity in Main Stock rather than repeating the old adjustments. To include empty container totals in the overview, name the inventory item with “Empty container” or “Returned bottle”.
- **Production & quality log:** select **Add production / quality log** to enter a date, optional batch reference, litres produced, pH, TDS, chlorine, and notes. Saved entries appear in the records table. These are operational notes only; YoShop does not interpret results as pass/fail or certify water quality.

Water Station stock and Main Stock are one inventory. Container custody/deposit movements remain a separate customer ledger; record those movements in the container form, and manage physical stock quantities in Main Stock.

## Sync and multi-device use

Water station records are saved locally and queued as individual cloud records, so the operator can keep working when temporarily offline. When connectivity returns, the existing sync queue retries them; the activity status helps distinguish pending from synced records. Other signed-in devices for the same shop receive cloud updates when connected.

Keep the app open and online while pending records upload. If an entry remains pending or an error is shown, check the device's connection and sign-in, then use the app's normal sync status controls. Offline changes cannot appear on another device until they reach the cloud. As with other POS data, confirm an important transaction in the sales list before repeating it.

## Important limitations

- Water mode is a workflow and reporting aid, not a standalone regulatory or water-quality compliance system.
- Container, deposit, production, and quality records are user-entered and do not replace accounting, inventory, delivery, or laboratory processes.
- Normal POS permissions still control who can open the Shop, customer, and station screens. Sales write access is required to record or edit station activity; configure staff access before sharing devices.
