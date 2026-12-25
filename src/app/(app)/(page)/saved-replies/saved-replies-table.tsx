import { IconPencil } from "@tabler/icons-react";

import { DeleteSavedReply } from "./delete-saved-reply";
import { SavedReplyDialog, type EditableSavedReply, type SavedReplyProduct } from "./saved-reply-dialog";

type Reply = EditableSavedReply & { productNames: string[] };

export function SavedRepliesTable({
  replies,
  products,
  isAdmin,
}: {
  replies: Reply[];
  products: SavedReplyProduct[];
  isAdmin: boolean;
}) {
  return (
    <div className="rounded-lg border border-border">
      <table className="w-full text-sm max-sm:block">
        <thead className="max-sm:hidden">
          <tr className="border-b border-border text-left text-muted">
            <th className="px-4 py-3 font-medium">Name</th>
            <th className="px-4 py-3 font-medium">Available in</th>
            <th className="px-4 py-3 font-medium">Reply</th>
            {isAdmin ? (
              <th className="px-4 py-3">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {replies.map((reply) => (
            <tr
              key={reply.id}
              className={`relative border-b border-border align-top last:border-0 max-sm:block max-sm:space-y-1 max-sm:p-4 ${
                isAdmin ? "hover:bg-hover max-sm:pe-20" : ""
              }`}
            >
              <td className="px-4 py-3 font-medium text-heading max-sm:block max-sm:p-0">
                {isAdmin ? (
                  <SavedReplyDialog products={products} reply={reply}>
                    {/* The stretched button makes the whole row open the editor. */}
                    <button type="button" className="text-start after:absolute after:inset-0">
                      {reply.name}
                    </button>
                  </SavedReplyDialog>
                ) : (
                  reply.name
                )}
              </td>
              <td className="px-4 py-3 text-body max-sm:block max-sm:p-0 max-sm:text-muted">
                {reply.productNames.length === 0 ? "All products" : reply.productNames.join(", ")}
              </td>
              <td className="max-w-md px-4 py-3 text-body max-sm:block max-sm:max-w-none max-sm:p-0">
                <p className="line-clamp-2 whitespace-pre-wrap">{reply.body}</p>
              </td>
              {isAdmin ? (
                // Clicks between the icons fall through to the row's button.
                <td className="pointer-events-none relative z-10 w-0 px-4 py-2 max-sm:absolute max-sm:end-2 max-sm:top-2 max-sm:w-auto max-sm:p-0">
                  <div className="flex items-center gap-2 text-muted">
                    <IconPencil className="size-4" aria-hidden />
                    <span className="pointer-events-auto">
                      <DeleteSavedReply id={reply.id} name={reply.name} />
                    </span>
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
