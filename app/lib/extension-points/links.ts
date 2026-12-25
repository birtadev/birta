/** Where the product sends a person outside the panel. */
export interface LinksExtension {
  /** The support address, or null where the person's own administrator is the support. */
  supportEmail(): string | null;
  /** The site the "Made with" mark on published pages leads to. */
  productSite(): string;
  /** Where a reader with no project of their own starts one; null where nobody can by themselves. */
  makeOwnPage(): string | null;
}
