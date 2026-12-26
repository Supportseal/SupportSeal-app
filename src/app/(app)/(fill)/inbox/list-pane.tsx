"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isToday, format } from "date-fns";
import { toast } from "sonner";
import {
  IconCircleCheck,
  IconMail,
  IconMessageCircle,
  IconPencil,
  IconSearch,
  IconX,
} from "@tabler/icons-react";

import { cn } from "@/lib/cn";
import { ProductMark } from "@/components/product-identity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { formatTicketRef } from "@/lib/ticket";
import { onDraftSignal } from "@/lib/draft-events";
import {
  closeExitDelay,
  nextConversationAfterCloseLoading,
  noteConversationStatus,
  publishVisibleConversations,
} from "@/lib/inbox-advance";
import { fetchWithRetry } from "@/lib/fetch-retry";
import { InboxListClient } from "@/lib/inbox-list-client";
import { connectInboxStream } from "@/lib/inbox-stream-client";
import { broadcastNotifyKick } from "@/lib/notifications/client";
import { visitorLabel } from "@/lib/contact-label";

import { setStatusAction } from "./actions";

type ConversationItem = {
  id: string;
  ticketNumber: number;
  status: "OPEN" | "PENDING" | "CLOSED";
  channel: "CHAT" | "EMAIL";
  subject: string | null;
  createdAt: string;
  lastMessageAt: string;
  product: { id: string; name: string; primaryColor: string };
  contact: { id: string; email: string | null; name: string | null };
  preview: string | null;
  tags: { id: string; name: string }[];
  /** An unsent draft reply or note is saved (draft-replies.md). */
  hasDraft: boolean;
};

type InboxResponse = {
  items: ConversationItem[];
  nextCursor: string | null;
  statusCounts: Record<string, number>;
};

const STATUS_TABS = [
  { id: "OPEN", label: "Open", counted: true },
  { id: "PENDING", label: "Pending", counted: true },
  { id: "CLOSED", label: "Closed", counted: false },
] as const;

function inboxListQuery(filters: { status: string; product: string; q: string; cursor?: string }) {
  const params = new URLSearchParams();
  if (!filters.q) params.set("status", filters.status);
  if (filters.product) params.set("product", filters.product);
  if (filters.q) params.set("q", filters.q);
  if (filters.cursor) params.set("cursor", filters.cursor);
  return `/api/inbox?${params.toString()}`;
}


/** Compact list timestamp: "now", "12m", "3h", "Tue", "27 Oct". */
const subscribeNoop = () => () => {};

/**
 * The row's time is relative to the browser's clock and time zone, so it is
 * only rendered once mounted: the server-rendered first page leaves it empty
 * rather than showing a label (and tooltip) computed on the server.
 */
function RowTime({ iso }: { iso: string }) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  return (
    <time
      className="shrink-0 text-xs tabular-nums text-muted"
      title={mounted ? new Date(iso).toLocaleString() : undefined}
      dateTime={iso}
    >
      {mounted ? relativeTime(iso) : null}
    </time>
  );
}

function relativeTime(iso: string) {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (isToday(date)) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return format(date, "EEE");
  return format(date, "d MMM");
}

export function ListPane({
  initial,
  products,
}: {
  initial: InboxResponse | null;
  products: { id: string; name: string; primaryColor: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedId = pathname.startsWith("/inbox/") ? pathname.split("/")[2] : null;

  const status = (searchParams.get("status") ?? "OPEN").toUpperCase();
  const product = searchParams.get("product") ?? "";
  const q = searchParams.get("q") ?? "";
  const scopedProduct = products.find((candidate) => candidate.id === product);

  const searchInputRef = useRef<HTMLInputElement>(null);
  // The server renders the default list (Open, all Products) on full page
  // loads; any other filter starts empty and fetches.
  const [seed] = useState(() => (status === "OPEN" && !product && !q ? initial : null));
  const [listState, setListState] = useState({
    data: seed,
    error: false,
    loadingMore: false,
    refreshing: false,
  });
  const { data, error, loadingMore, refreshing } = listState;

  // Draft markers this tab changed since the list was fetched (the composer
  // autosaves without a list refetch). Dropped once the list agrees, and on
  // any realtime event, after which the refetch is the truth.
  const [draftOverrides, setDraftOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [overridesSeen, setOverridesSeen] = useState(data);
  if (overridesSeen !== data) {
    setOverridesSeen(data);
    if (data && draftOverrides.size > 0) {
      const next = new Map(draftOverrides);
      for (const item of data.items) if (next.get(item.id) === item.hasDraft) next.delete(item.id);
      if (next.size !== draftOverrides.size) setDraftOverrides(next);
    }
  }
  useEffect(
    () =>
      onDraftSignal(({ conversationId, hasDraft }) =>
        setDraftOverrides((current) => new Map(current).set(conversationId, hasDraft)),
      ),
    [],
  );
  const clientRef = useRef<InboxListClient<ConversationItem> | null>(null);
  const selectedIdRef = useRef(selectedId);
  // Declared before the refresh effect so a navigation's refresh already sees it.
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  const filtersRef = useRef<string | null>(null);

  useEffect(() => {
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      const filters = inboxListQuery({ status, product, q });
      if (filtersRef.current !== filters || !clientRef.current) {
        clientRef.current?.cancel();
        // Only the first client starts from the server-rendered page; later
        // filter changes start empty, as before.
        const start = filtersRef.current === null ? seed : null;
        filtersRef.current = filters;
        clientRef.current = new InboxListClient(async (cursor, signal) => {
          // A brief network stall should not put an error in front of the agent.
          const response = await fetchWithRetry(inboxListQuery({ status, product, q, cursor }), { signal });
          if (!response.ok) throw new Error("Couldn't load conversations");
          return (await response.json()) as InboxResponse;
        }, setListState, () => selectedIdRef.current, start);
      }
      void clientRef.current.refresh();
    });
    return () => {
      disposed = true;
      clientRef.current?.cancel();
    };
  }, [status, product, q, pathname, seed]);

  // Let the thread pane see the list as shown (for advancing after Close).
  useEffect(() => {
    publishVisibleConversations(data?.items ?? [], data?.nextCursor
      ? async () => (await clientRef.current?.loadMoreSettled()) ?? { outcome: "skipped", items: [] }
      : null);
    return () => publishVisibleConversations([], null);
  }, [data]);

  // Realtime: refetch the list (debounced) when a conversation in this
  // Workspace changes (ADR-0003 SSE; refetch-on-event keeps it correct even
  // across processes).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefetch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void clientRef.current?.refresh(), 400);
    };
    const disconnect = connectInboxStream({
      onConversation: () => {
        broadcastNotifyKick();
        setDraftOverrides((current) => (current.size > 0 ? new Map() : current));
        scheduleRefetch();
      },
      // Back after a dropped stream: anything may have changed meanwhile,
      // so the refetch, not a local guess, decides the Draft markers.
      onResync: () => {
        setDraftOverrides((current) => (current.size > 0 ? new Map() : current));
        scheduleRefetch();
      },
    });
    return () => {
      disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  const closeConversation = async (item: ConversationItem, exited: Promise<void> = Promise.resolve()) => {
    const client = clientRef.current;
    if (!client) return;
    // Closing the open thread moves on to the next one in this queue, like the
    // header's Close; the target is picked before the row leaves the list.
    const advanceTarget = item.id === selectedId ? await nextConversationAfterCloseLoading(item.id) : null;
    const advancePath =
      advanceTarget?.kind === "next" ? `/inbox/${advanceTarget.id}` : advanceTarget?.kind === "last" ? "/inbox" : null;
    // The save starts now; the row's exit animation only times the removal.
    const saved = (async () => {
      try {
        return (await setStatusAction({ conversationId: item.id, status: "CLOSED" })).error;
      } catch {
        return "Couldn't close the conversation. Check your connection and try again.";
      }
    })();
    await exited;
    // The filters may have changed during the awaits above, swapping in a new
    // client; only the live one gets the optimistic removal. A stale one still
    // closes the conversation, and the refresh below corrects the list.
    const stale = clientRef.current !== client;
    const pending = stale ? null : client.removeItem(item.id, { from: item.status, to: "CLOSED" });
    if (!stale && !pending) return;
    // The filters may change while the save is in flight, which swaps in a new
    // client; an orphaned one must never publish its stale-filter rows.
    const syncAfterMove = () => {
      void clientRef.current?.refresh();
      if (item.id === selectedId) router.refresh();
    };
    const error = await saved;
    if (error) {
      if (clientRef.current === client) pending?.rollback();
      else pending?.settle();
      toast.error(error);
      return;
    }
    pending?.settle();
    noteConversationStatus(item.id, "CLOSED");
    toast("Conversation closed", {
      action: {
        label: "Undo",
        onClick: () => {
          void setStatusAction({ conversationId: item.id, status: item.status })
            .then((result) => result.error)
            .catch(() => "Couldn't undo. Check your connection and try again.")
            .then((undoError) => {
              if (undoError) {
                toast.error(undoError);
                return;
              }
              noteConversationStatus(item.id, item.status);
              // Like the header's Undo: only pull the agent back if they are
              // still where Close left them.
              if (advancePath && window.location.pathname === advancePath) {
                void clientRef.current?.refresh();
                router.push(`/inbox/${item.id}${searchParams.size ? `?${searchParams.toString()}` : ""}`);
              } else {
                syncAfterMove();
              }
            });
        },
      },
    });
    if (advancePath && window.location.pathname === `/inbox/${item.id}`) {
      const query = searchParams.size ? `?${searchParams.toString()}` : "";
      void clientRef.current?.refresh();
      router.push(`${advancePath}${query}`);
    } else {
      syncAfterMove();
    }
  };

  const updateParams = (mutate: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    router.replace(`/inbox${params.size ? `?${params.toString()}` : ""}`, { scroll: false });
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      const value = (searchInputRef.current?.value ?? "").trim();
      updateParams((params) => {
        if (value) params.set("q", value);
        else params.delete("q");
      });
    }
    if (event.key === "Escape") {
      if (searchInputRef.current) searchInputRef.current.value = "";
      if (q) updateParams((params) => params.delete("q"));
    }
  };

  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-col border-e border-border bg-surface lg:w-[22.5rem] xl:w-[22.5rem]",
        selectedId && "hidden lg:flex",
      )}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        {scopedProduct ? (
          <ProductMark name={scopedProduct.name} color={scopedProduct.primaryColor} />
        ) : null}
        <span className="truncate text-sm font-medium text-heading">
          {scopedProduct?.name ?? (product ? "Product not found" : "All products")}
        </span>
        {product ? (
          <button
            type="button"
            className="rounded p-1 text-muted hover:bg-hover hover:text-heading"
            aria-label="Show all products"
            onClick={() =>
              updateParams((params) => {
                params.delete("product");
              })
            }
          >
            <IconX className="size-4" />
          </button>
        ) : null}
      </div>

      <div className="shrink-0 px-3 py-2">
        <div className="relative">
          <IconSearch className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            ref={searchInputRef}
            key={q}
            type="search"
            defaultValue={q}
            onKeyDown={onSearchKeyDown}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="h-8 w-full rounded-md border border-border-strong bg-surface ps-8 pe-2 text-sm text-heading placeholder:text-muted focus-visible:outline-2 focus-visible:outline-primary"
          />
        </div>
      </div>

      {q ? (
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 text-xs text-muted">
          <span>
            Results for <strong className="text-heading">{q}</strong>
          </span>
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => updateParams((params) => params.delete("q"))}
          >
            Clear
          </button>
        </div>
      ) : (
        <div
          className="flex shrink-0 gap-1 border-b border-border px-2"
          role="tablist"
          aria-label="Conversation status"
        >
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={status === tab.id}
              onClick={() => updateParams((params) => params.set("status", tab.id))}
              className={cn(
                "-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-sm transition-colors",
                status === tab.id
                  ? "border-primary text-heading"
                  : "border-transparent text-body hover:text-heading",
              )}
            >
              {tab.label}
              {tab.counted ? (
                <span className="text-xs text-muted">{data?.statusCounts[tab.id] ?? ""}</span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <div className="p-4 text-sm text-danger">
            Couldn&apos;t load conversations.{" "}
            <button type="button" className="text-primary hover:underline" onClick={() => void clientRef.current?.refresh()}>
              Retry
            </button>
          </div>
        ) : null}
        {!data ? (error ? null : (
          <ListSkeleton />
        )) : data.items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">
            {q
              ? `No conversations match "${q}".`
              : `No ${status.toLowerCase()} conversations.`}
          </p>
        ) : (
          <>
            <ul aria-label="Conversations">
              {data.items.map((item) => (
                <ConversationRow
                  key={item.id}
                  item={item}
                  hasDraft={draftOverrides.get(item.id) ?? item.hasDraft}
                  selected={item.id === selectedId}
                  query={q}
                  showProduct={!product}
                  onClose={closeConversation}
                />
              ))}
            </ul>
            {data.nextCursor ? (
              <div className="p-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => void clientRef.current?.loadMore()}
                  disabled={loadingMore || refreshing}
                >
                  {loadingMore ? <Spinner size={14} /> : null}
                  {loadingMore ? "Loading…" : "Load more"}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/** Rows in the shape of `ConversationRow` while a filter's first page loads. */
function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading conversations">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex gap-3 border-b border-border px-4 py-3.5">
          <Skeleton className="mt-0.5 size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-4 w-11/12" />
            <Skeleton className="mt-3 h-3.5 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Up to two initials for the contact avatar; "?" for anonymous visitors. */
function contactInitials(contact: ConversationItem["contact"]) {
  const name = contact.name?.trim();
  if (name) {
    const parts = name.split(/\s+/u).filter(Boolean);
    return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
  }
  if (contact.email) return contact.email[0]!.toUpperCase();
  return "?";
}

function ConversationRow({
  item,
  hasDraft,
  selected,
  query,
  showProduct,
  onClose,
}: {
  item: ConversationItem;
  hasDraft: boolean;
  selected: boolean;
  query: string;
  /** Off while the list is filtered to one product. */
  showProduct: boolean;
  onClose: (item: ConversationItem, exited: Promise<void>) => void;
}) {
  const searchParams = useSearchParams();
  const [collapsing, setCollapsing] = useState(false);
  const params = new URLSearchParams(searchParams.toString());
  if (query) params.set("q", query);
  const closable = item.status !== "CLOSED";
  const label = visitorLabel(item.contact);
  // Email threads lead with their subject; chats lead with the latest message.
  const headline = item.subject ?? item.preview ?? "No messages yet";
  const preview = item.subject ? item.preview : null;
  const ChannelIcon = item.channel === "EMAIL" ? IconMail : IconMessageCircle;

  return (
    <li className={cn("group relative", collapsing && "row-collapse")}>
      <Link
        href={`/inbox/${item.id}${params.size ? `?${params.toString()}` : ""}`}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex gap-3 border-b border-border px-4 py-3.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
          selected
            ? "bg-primary-label"
            : "hover:bg-hover",
        )}
      >
        <span className="relative mt-0.5 size-9 shrink-0 self-start" aria-hidden>
          <span className="flex size-9 items-center justify-center rounded-full bg-secondary-label text-xs font-semibold text-body ring-1 ring-inset ring-border">
            {contactInitials(item.contact)}
          </span>
          <ProductMark
            name={item.product.name}
            color={item.product.primaryColor}
            className="absolute -end-1 -bottom-1 size-4 rounded-[0.3125rem] text-[0.5625rem] ring-2 ring-surface"
          />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-heading">{label}</span>
            <RowTime iso={item.lastMessageAt} />
          </span>

          <span className={cn("mt-0.5 block text-sm text-heading", preview ? "truncate font-medium" : "line-clamp-2 text-body")}>
            {headline}
          </span>
          {preview ? <span className="mt-0.5 block truncate text-sm text-muted">{preview}</span> : null}

          <span className={cn("mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted", closable && "pe-9")}>
            <ChannelIcon className="size-3.5 shrink-0" aria-label={item.channel === "EMAIL" ? "Email" : "Chat"} />
            {showProduct ? <span className="min-w-0 truncate">{item.product.name}</span> : null}
            <span className="shrink-0 tabular-nums">{formatTicketRef(item.ticketNumber)}</span>
            {hasDraft ? (
              <span className="flex shrink-0 items-center gap-0.5 font-medium text-warning">
                <IconPencil className="size-3.5" aria-hidden />
                Draft
              </span>
            ) : null}
            {item.tags.slice(0, 2).map((tag) => (
              <Badge
                key={tag.id}
                variant="light"
                color="secondary"
                pill={false}
                className="max-w-24 shrink-0 truncate px-1.5 py-0 text-[0.6875rem]"
              >
                {tag.name}
              </Badge>
            ))}
            {item.tags.length > 2 ? <span className="shrink-0">+{item.tags.length - 2}</span> : null}
            {/* The tabs already say the status; search results mix them. */}
            {query && item.status !== "OPEN" ? (
              <Badge
                variant="light"
                color={item.status === "PENDING" ? "warning" : "secondary"}
                pill={false}
                className="ms-auto shrink-0 px-1.5 py-0 text-[0.6875rem]"
              >
                {item.status.toLowerCase()}
              </Badge>
            ) : null}
          </span>
        </span>
      </Link>
      {closable ? (
        // A sibling of the link (a button inside an anchor is invalid HTML).
        // Always shown on touch screens; revealed on hover or focus where a
        // pointer can hover.
        <button
          type="button"
          aria-label={`Close conversation with ${label}`}
          title="Close conversation"
          className="absolute end-1.5 bottom-1.5 flex size-9 items-center justify-center rounded-md text-muted transition hover:bg-surface hover:text-success hover:shadow-sm focus-visible:outline-2 focus-visible:outline-primary [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
          onClick={(event) => {
            // Never let the click reach the row (and open the thread).
            event.preventDefault();
            event.stopPropagation();
            setCollapsing(true);
            const exited = closeExitDelay();
            void Promise.resolve(onClose(item, exited)).finally(() => setCollapsing(false));
          }}
        >
          <IconCircleCheck className="size-[1.125rem]" aria-hidden />
        </button>
      ) : null}
    </li>
  );
}
