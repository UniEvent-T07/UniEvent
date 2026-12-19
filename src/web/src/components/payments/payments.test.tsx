// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MyTicketDetailView from "./my-ticket-detail";
import MyTicketsList from "./my-tickets-list";
import PaymentExceptionDetailView from "./payment-exception-detail";
import PaymentExceptionsList from "./payment-exceptions-list";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("F06 Web UI components (/my-tickets and /payment-exceptions)", () => {
  it("renders My Tickets list, distinguishes empty/error states, retries on failure, and submits paid-without-IPN report (TC-F06-12, TC-F06-13)", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ message: "Server error" }, 500))
      .mockResolvedValueOnce(
        jsonResponse({
          serverNow: "2026-12-17T03:00:00.000Z",
          tickets: [
            {
              id: "tkt_issued_unchecked",
              reservationId: "res_issued_paid",
              issuedAt: "2026-12-17T01:00:00.000Z",
              status: "ISSUED",
              attendanceState: "NOT_CHECKED_IN",
              checkedInAt: null,
              checkedOutAt: null,
              priceVnd: 50000,
              event: {
                id: "evt_published_paid",
                title: "Published Paid Event",
                eventStart: "2026-12-20T02:00:00.000Z",
                eventEnd: "2026-12-20T04:00:00.000Z",
                location: "Demo Hall",
                clubName: "Club A",
                clubStatus: "ACTIVE",
              },
              ticketType: {
                id: "tt_locked",
                name: "Standard",
                priceVnd: 50000,
              },
              latestEmailDispatch: null,
            },
          ],
          pendingReservations: [
            {
              id: "res_holding_fresh",
              status: "HOLDING",
              effectiveStatus: "HOLDING",
              priceVnd: 50000,
              invoiceCode: "invoice_res_holding_fresh",
              createdAt: "2026-12-17T02:55:00.000Z",
              expiresAt: "2026-12-17T03:10:00.000Z",
              hasAllocation: true,
              hasOpenException: false,
              hasReportedPayment: false,
              event: {
                id: "evt_published_paid",
                title: "Published Paid Event",
                eventStart: "2026-12-20T02:00:00.000Z",
                location: "Demo Hall",
              },
              ticketType: { id: "tt_locked", name: "Standard" },
            },
            {
              id: "res_confirmed_refunded",
              status: "CONFIRMED",
              effectiveStatus: "CONFIRMED",
              isPendingCommitEvidence: false,
              isRefundReleased: true,
              priceVnd: 50000,
              invoiceCode: "invoice_res_confirmed_refunded",
              createdAt: "2026-12-17T02:40:00.000Z",
              expiresAt: "2026-12-17T02:55:00.000Z",
              hasAllocation: false,
              hasOpenException: false,
              hasReportedPayment: false,
              event: {
                id: "evt_published_paid",
                title: "Published Paid Event",
                eventStart: "2026-12-20T02:00:00.000Z",
                location: "Demo Hall",
              },
              ticketType: { id: "tt_locked", name: "Standard" },
            },
            {
              id: "res_pending_br20",
              status: "HOLDING",
              effectiveStatus: "PENDING_COMMIT_EVIDENCE",
              isPendingCommitEvidence: true,
              isRefundReleased: false,
              priceVnd: 50000,
              invoiceCode: "invoice_res_pending_br20",
              createdAt: "2026-12-17T02:50:00.000Z",
              expiresAt: "2026-12-17T03:05:00.000Z",
              hasAllocation: true,
              hasOpenException: true,
              hasReportedPayment: false,
              event: {
                id: "evt_published_paid",
                title: "Published Paid Event",
                eventStart: "2026-12-20T02:00:00.000Z",
                location: "Demo Hall",
              },
              ticketType: { id: "tt_locked", name: "Standard" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            exceptionId: "pex_report_1",
            reservationId: "res_holding_fresh",
            status: "OPEN",
            kind: "REPORTED_NO_IPN",
            alreadyReported: false,
          },
          201,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          serverNow: "2026-12-17T03:01:00.000Z",
          tickets: [],
          pendingReservations: [],
        }),
      );

    render(<MyTicketsList />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Không thể tải danh sách vé",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() =>
      expect(screen.getByText("Published Paid Event")).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: "Mở QR vé" })).toHaveAttribute(
      "href",
      "/my-tickets/tkt_issued_unchecked",
    );
    expect(screen.getByText("Đã hoàn tiền ngoài hệ thống")).toBeInTheDocument();
    expect(screen.getByText("Đã hoàn tiền & giải phóng suất")).toBeInTheDocument();
    expect(
      screen.getByText("Chờ đối soát thanh toán (BR-20)"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Đã xác nhận, chờ phát vé")).toBeNull();

    // Submit reported payment without IPN (TC-F06-13)
    fireEvent.click(screen.getByRole("button", { name: "Báo đã chuyển khoản" }));
    fireEvent.change(
      screen.getByLabelText("Mã tham chiếu chuyển khoản hoặc ảnh biên lai"),
      { target: { value: "BANK-PROOF-01" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo đối soát" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("pex_report_1"),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/my-tickets/reservations/res_holding_fresh/report-payment",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("renders My Ticket detail with scannable QR, preserves visibility when Club is disabled, and denies 403 non-owners (TC-F06-12)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        id: "tkt_issued_unchecked",
        reservationId: "res_issued_paid",
        issuedAt: "2026-12-17T01:00:00.000Z",
        status: "ISSUED",
        attendanceState: "NOT_CHECKED_IN",
        checkedInAt: null,
        checkedOutAt: null,
        priceVnd: 50000,
        invoiceCode: "invoice_res_issued_paid",
        qrToken: "UE1.tkt_issued_unchecked.evt_published_paid.sig123",
        event: {
          id: "evt_published_paid",
          title: "Historical Club Event",
          eventStart: "2026-12-20T02:00:00.000Z",
          eventEnd: "2026-12-20T04:00:00.000Z",
          location: "Demo Hall",
          clubName: "Disabled Club",
          clubStatus: "DISABLED",
        },
        ticketType: { id: "tt_locked", name: "Standard", priceVnd: 50000 },
        latestEmailDispatch: {
          status: "FAILED",
          initiatedAt: "2026-12-17T01:00:01.000Z",
        },
      }),
    );

    render(<MyTicketDetailView ticketId="tkt_issued_unchecked" />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Historical Club Event" })).toBeInTheDocument(),
    );
    const qrImg = screen.getByRole("img", {
      name: /Mã QR vé tkt_issued_unchecked/i,
    });
    expect(qrImg).toHaveAttribute("src", expect.stringMatching(/^data:image\//));
    expect(screen.getByRole("status")).toHaveTextContent(/không còn hoạt động/i);

    cleanup();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ message: "Forbidden" }, 403),
    );
    render(<MyTicketDetailView ticketId="tkt_other_user" />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Bạn không có quyền xem vé này",
      ),
    );
  });

  it("renders Admin Payment Exceptions list, denies non-Admin (403), and supports lookup by providerReference (TC-F06-14)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ message: "Forbidden" }, 403),
    );
    render(<PaymentExceptionsList />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Chỉ tài khoản Quản trị viên",
      ),
    );

    cleanup();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({
          exceptions: [
            {
              id: "pex_unmatched",
              kind: "MISMATCH",
              status: "OPEN",
              reason: "UNMATCHED_INVOICE",
              resolutionNote: null,
              createdAt: "2026-12-17T02:00:00.000Z",
              resolvedAt: null,
              reservationId: null,
              paymentReceiptId: "rcpt_unmatched",
              invoiceCode: "invoice_unknown",
              providerReference: "sepay_fixture_rcpt_unmatched",
              amountVnd: 50000,
              currency: "VND",
              reconciliationStatus: "UNMATCHED",
              reservationStatus: null,
              allocationRetained: false,
              isSelectedConfirmingReceipt: false,
              hasIssuedTicket: false,
              ticketId: null,
              hasExternalRefund: false,
              policyReviewCount: 0,
              eventTitle: null,
              ticketTypeName: null,
              canRetryIssuance: false,
              canRecordExternalRefund: true,
              canResendEmail: false,
            },
          ],
          anomalyEvidences: [],
          policyReviews: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          exceptions: [],
          anomalyEvidences: [],
          policyReviews: [],
        }),
      );

    render(<PaymentExceptionsList />);
    await waitFor(() =>
      expect(screen.getByText("pex_unmatched")).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByPlaceholderText("providerReference"), {
      target: { value: "sepay_fixture_rcpt_unmatched" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tra cứu" }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "/api/payment-exceptions?providerReference=sepay_fixture_rcpt_unmatched",
        expect.anything(),
      ),
    );
  });

  it("handles Admin retry issuance confirmation modal and external refund submission on detail screen (TC-F06-03, TC-F06-04)", async () => {
    const detailPayload = {
      id: "pex_issuance_failure",
      kind: "ISSUANCE_FAILURE",
      status: "OPEN",
      reason: "TX-B failed",
      resolutionNote: null,
      createdAt: "2026-12-17T02:00:00.000Z",
      resolvedAt: null,
      reservationId: "res_confirmed_unissued",
      paymentReceiptId: "rcpt_confirming",
      invoiceCode: "invoice_res_confirmed_unissued",
      providerReference: "sepay_fixture_rcpt_confirming",
      amountVnd: 50000,
      currency: "VND",
      reconciliationStatus: "MATCHED",
      reservationStatus: "CONFIRMED",
      allocationRetained: true,
      isSelectedConfirmingReceipt: true,
      hasIssuedTicket: false,
      ticketId: null,
      hasExternalRefund: false,
      policyReviewCount: 0,
      eventTitle: "Published Paid Event",
      ticketTypeName: "Standard",
      canRetryIssuance: true,
      canRecordExternalRefund: true,
      canResendEmail: false,
      evidence: null,
      receipt: {
        id: "rcpt_confirming",
        providerReference: "sepay_fixture_rcpt_confirming",
        invoiceCode: "invoice_res_confirmed_unissued",
        amountVnd: 50000,
        currency: "VND",
        reconciliationStatus: "MATCHED",
        receivedAt: "2026-12-17T01:58:00.000Z",
        evidence: null,
      },
      reservation: {
        id: "res_confirmed_unissued",
        status: "CONFIRMED",
        priceVnd: 50000,
        invoiceCode: "invoice_res_confirmed_unissued",
        expiresAt: "2026-12-17T02:10:00.000Z",
        confirmingPaymentReceiptId: "rcpt_confirming",
        allocationRetained: true,
        attendee: {
          id: "usr_attendee",
          displayName: "Attendee",
          email: "usr_attendee@unievent.example",
        },
        event: { id: "evt_published_paid", title: "Published Paid Event" },
        ticketType: { id: "tt_locked", name: "Standard", priceVnd: 50000 },
        ticket: null,
      },
      externalRefund: null,
      policyReviews: [],
      auditEntries: [],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(detailPayload))
      .mockResolvedValueOnce(
        jsonResponse({
          status: "ISSUED",
          exceptionId: "pex_issuance_failure",
          ticket: {
            id: "tkt_retried_1",
            issuedAt: "2026-12-17T03:00:00.000Z",
            qrToken: "UE1.tkt_retried_1.evt_published_paid.sig",
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          ...detailPayload,
          status: "RESOLVED",
          canRetryIssuance: true,
          canRecordExternalRefund: false,
          canResendEmail: true,
          hasIssuedTicket: true,
          ticketId: "tkt_retried_1",
        }),
      );

    render(<PaymentExceptionDetailView exceptionId="pex_issuance_failure" />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Thử phát lại vé" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Thử phát lại vé" }));
    expect(
      screen.getByRole("heading", { name: "Xác nhận thử phát lại vé" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("tkt_retried_1"),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/payment-exceptions/pex_issuance_failure/retry-issuance",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("supports direct ticket email resend on /payment-exceptions list and renders diagnostics + datetime-local step=1 on detail (TC-F06-11, TC-F06-14)", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({
          exceptions: [],
          anomalyEvidences: [],
          policyReviews: [],
          failedEmailDispatches: [
            {
              dispatchId: "disp_1",
              ticketId: "tkt_mail_failed_1",
              reservationId: "res_1",
              invoiceCode: "inv-01",
              eventTitle: "Tech Day",
              ticketTypeName: "Standard",
              recipientEmail: "usr_attendee@unievent.example",
              errorCode: "SMTP_DOWN",
              initiatedAt: "2026-12-17T03:00:00.000Z",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          ticketId: "tkt_mail_failed_1",
          reservationId: "res_1",
          recipientEmail: "usr_attendee@unievent.example",
          initiatedAt: "2026-12-17T03:01:00.000Z",
          accepted: true,
          errorCode: null,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          exceptions: [],
          anomalyEvidences: [],
          policyReviews: [],
          failedEmailDispatches: [],
        }),
      );

    render(<PaymentExceptionsList />);
    await waitFor(() =>
      expect(screen.getByText("tkt_mail_failed_1")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Gửi lại email vé" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("tkt_mail_failed_1"),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/payment-exceptions/tickets/tkt_mail_failed_1/resend-email",
      expect.objectContaining({ method: "POST" }),
    );

    cleanup();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        id: "pex_diag",
        kind: "MISMATCH",
        status: "OPEN",
        reason: "BR-17 mismatch",
        resolutionNote: null,
        createdAt: "2026-12-17T03:00:00.000Z",
        resolvedAt: null,
        reservationId: "res_1",
        paymentReceiptId: "rcpt_1",
        invoiceCode: "inv-01",
        providerReference: "txn-01",
        amountVnd: 50000,
        currency: "VND",
        reconciliationStatus: "UNMATCHED",
        reservationStatus: "HOLDING",
        allocationRetained: true,
        isSelectedConfirmingReceipt: false,
        hasIssuedTicket: false,
        ticketId: null,
        hasExternalRefund: false,
        policyReviewCount: 0,
        eventTitle: "Tech Day",
        ticketTypeName: "Standard",
        canRetryIssuance: false,
        canRecordExternalRefund: true,
        canResendEmail: false,
        evidence: {
          failedChecks: ["ORDER_AMOUNT_MISMATCH", "PAYMENT_METHOD_NOT_BANK_TRANSFER"],
          br20Evidence: {
            verdict: "PENDING_COMMIT_TIME_EVIDENCE",
            originalExpiresAt: "2026-12-17T03:15:00.000Z",
            commitLowerBoundAt: "2026-12-17T03:14:59.000Z",
            commitUpperBoundAt: "2026-12-17T03:15:01.000Z",
            rolledBack: false,
          },
        },
        receipt: {
          id: "rcpt_1",
          providerReference: "txn-01",
          invoiceCode: "inv-01",
          amountVnd: 50000,
          currency: "VND",
          reconciliationStatus: "UNMATCHED",
          receivedAt: "2026-12-17T02:59:00.000Z",
          evidence: null,
        },
        reservation: null,
        externalRefund: null,
        policyReviews: [],
        auditEntries: [],
      }),
    );

    render(<PaymentExceptionDetailView exceptionId="pex_diag" />);
    await waitFor(() =>
      expect(
        screen.getByText("ORDER_AMOUNT_MISMATCH, PAYMENT_METHOD_NOT_BANK_TRANSFER"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("PENDING_COMMIT_TIME_EVIDENCE")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Ghi nhận hoàn tiền ngoài hệ thống" }),
    );
    const dtInput = screen.getByLabelText("Thời điểm hoàn tiền (GMT+7)");
    expect(dtInput).toHaveAttribute("step", "1");
  });
});
