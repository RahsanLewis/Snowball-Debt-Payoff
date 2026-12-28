import { TryPurchase } from "@/demo/try-purchase";

// The only page of the demo that sends the fraud detector a purchase: see src/demo/detector-client.ts.
export default function TryPurchasePage() {
  return <TryPurchase />;
}
