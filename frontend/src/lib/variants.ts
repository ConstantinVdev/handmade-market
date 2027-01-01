import {authorizedFetch, type LocalizedText} from '@/lib/auth';
import {
  ProductApiError,
  isProductVariant,
  toProductApiError,
  type ProductVariant
} from '@/lib/products';

export interface ProductVariantInput {
  sku: string | null;
  title: LocalizedText;
  attributes: Record<string, string>;
  price: string;
  compare_at_price?: string | null;
  stock: number;
  is_default?: boolean;
  position?: number;
}

function variantPath(productId: number, variantId?: number): string {
  const base = `/api/master/products/${encodeURIComponent(String(productId))}/variants`;
  return variantId === undefined ? base : `${base}/${encodeURIComponent(String(variantId))}`;
}

async function readVariant(response: Response): Promise<ProductVariant> {
  if (!response.ok) {
    throw await toProductApiError(response);
  }
  const payload: unknown = await response.json();
  if (!isProductVariant(payload)) {
    throw new ProductApiError(response.status, 'Unexpected product variant payload');
  }
  return payload;
}

export async function createProductVariant(
  productId: number,
  input: ProductVariantInput
): Promise<ProductVariant> {
  const response = await authorizedFetch(variantPath(productId), {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input)
  });
  return readVariant(response);
}

export async function updateProductVariant(
  productId: number,
  variantId: number,
  input: ProductVariantInput
): Promise<ProductVariant> {
  const response = await authorizedFetch(variantPath(productId, variantId), {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input)
  });
  return readVariant(response);
}

export async function deleteProductVariant(productId: number, variantId: number): Promise<void> {
  const response = await authorizedFetch(variantPath(productId, variantId), {method: 'DELETE'});
  if (!response.ok) {
    throw await toProductApiError(response);
  }
}
