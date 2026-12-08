import * as React from "react"
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Dependency-free pagination primitives.
 *
 * The previous implementation imported `@radix-ui/react-pagination`, which does
 * not exist on npm. These are plain semantic elements (nav / ul / li / a) with
 * the same exported API, so existing callers keep working.
 */

const Pagination = ({ className, ...props }: React.ComponentProps<"nav">) => (
  <nav
    role="navigation"
    aria-label="pagination"
    className={cn("mx-auto flex w-full justify-center", className)}
    {...props}
  />
)
Pagination.displayName = "Pagination"

const PaginationContent = React.forwardRef<HTMLUListElement, React.ComponentProps<"ul">>(
  ({ className, ...props }, ref) => (
    <ul
      ref={ref}
      className={cn("flex flex-row items-center justify-center gap-1 select-none", className)}
      {...props}
    />
  )
)
PaginationContent.displayName = "PaginationContent"

const PaginationItem = React.forwardRef<HTMLLIElement, React.ComponentProps<"li">>(
  ({ className, ...props }, ref) => (
    <li ref={ref} className={cn("flex items-center justify-center", className)} {...props} />
  )
)
PaginationItem.displayName = "PaginationItem"

type PaginationLinkProps = {
  isActive?: boolean
  size?: "default" | "icon"
  disabled?: boolean
} & React.ComponentProps<"a">

const PaginationLink = ({
  className,
  isActive,
  size = "default",
  disabled,
  onClick,
  ...props
}: PaginationLinkProps) => (
  <a
    aria-current={isActive ? "page" : undefined}
    aria-disabled={disabled || undefined}
    data-active={isActive ? "page" : undefined}
    data-size={size}
    onClick={(event) => {
      if (disabled) {
        event.preventDefault()
        return
      }
      onClick?.(event)
    }}
    className={cn(
      "flex items-center justify-center rounded-md text-sm px-2.5 py-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
      "data-[active=page]:bg-accent data-[active=page]:text-accent-foreground",
      "aria-disabled:pointer-events-none aria-disabled:opacity-50",
      size === "icon" && "size-9 p-0",
      className
    )}
    {...props}
  />
)
PaginationLink.displayName = "PaginationLink"

const PaginationEllipsis = ({ className, ...props }: React.ComponentProps<"span">) => (
  <span
    aria-hidden="true"
    className={cn("flex size-9 items-center justify-center px-2.5", className)}
    {...props}
  >
    <MoreHorizontal className="size-4" />
    <span className="sr-only">More pages</span>
  </span>
)
PaginationEllipsis.displayName = "PaginationEllipsis"

export {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationEllipsis,
  ChevronLeft,
  ChevronRight,
}
