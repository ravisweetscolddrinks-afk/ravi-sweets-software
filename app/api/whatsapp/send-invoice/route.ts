import { NextRequest, NextResponse } from "next/server";

function formatWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { phone, customerName, billNumber, amount, date } = body || {};

    if (!phone || !billNumber) {
      return NextResponse.json(
        { error: "Customer phone number and bill number are required." },
        { status: 400 }
      );
    }

    const accessToken = process.env.META_ACCESS_TOKEN;
    const phoneNumberId =
      process.env.META_PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID;

    if (!accessToken) {
      return NextResponse.json(
        { error: "META_ACCESS_TOKEN is not configured in .env." },
        { status: 500 }
      );
    }

    if (!phoneNumberId) {
      return NextResponse.json(
        {
          error:
            "META_PHONE_NUMBER_ID is not configured in .env. Please add your WhatsApp Phone Number ID.",
          code: "MISSING_PHONE_NUMBER_ID",
        },
        { status: 400 }
      );
    }

    const toPhone = formatWhatsAppPhone(String(phone));
    if (toPhone.length < 10) {
      return NextResponse.json(
        { error: "Please enter a valid 10-digit WhatsApp mobile number." },
        { status: 400 }
      );
    }

    const payload = {
      messaging_product: "whatsapp",
      to: toPhone,
      type: "template",
      template: {
        name: "clients_invoice_notification",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: String(customerName || "Customer").trim() },
              { type: "text", text: String(billNumber).trim() },
              { type: "text", text: String(amount || "0").trim() },
              { type: "text", text: String(date || "").trim() },
            ],
          },
          {
            type: "button",
            sub_type: "url",
            index: "0",
            parameters: [{ type: "text", text: String(billNumber).trim() }],
          },
        ],
      },
    };

    const metaRes = await fetch(
      `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    const metaData = await metaRes.json().catch(() => ({}));

    if (!metaRes.ok) {
      const errMsg =
        metaData?.error?.message ||
        `Meta WhatsApp API failed with status ${metaRes.status}`;
      return NextResponse.json(
        { error: errMsg, details: metaData?.error || metaData },
        { status: metaRes.status }
      );
    }

    return NextResponse.json({
      success: true,
      messageId: metaData?.messages?.[0]?.id || null,
      to: toPhone,
    });
  } catch (err: any) {
    console.error("WhatsApp send-invoice error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to send WhatsApp invoice." },
      { status: 500 }
    );
  }
}
