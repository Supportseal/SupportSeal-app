"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateProductAction, type ProductFormState } from "../actions";

const initialState: ProductFormState = {};

export function NameForm({ product }: { product: { id: string; name: string; primaryColor: string } }) {
  const [state, formAction, pending] = useActionState(updateProductAction, initialState);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="productId" value={product.id} />
      <div className="flex gap-4">
        <div className="flex-1">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" defaultValue={product.name} required maxLength={60} />
        </div>
        <div>
          <Label htmlFor="primaryColor">Colour</Label>
          <Input
            id="primaryColor"
            name="primaryColor"
            type="color"
            defaultValue={product.primaryColor}
            className="w-16 p-1"
          />
        </div>
      </div>
      {state.error ? (
        <p className="text-sm text-danger" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save name and colour"}
      </Button>
    </form>
  );
}
