import { redirect } from "next/navigation";

/** Old address: requests of every kind are now in one inbox. */
export default function OldLeaveRequests() {
  redirect("/requests?type=leave");
}
