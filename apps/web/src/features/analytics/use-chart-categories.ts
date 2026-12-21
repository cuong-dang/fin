import { listCategoriesWithDeleted } from "@/lib/endpoints";

import { useQuery } from "@tanstack/react-query";

/**
 * The categories the charts count: the workspace's, and the deleted
 * ones lines still use, since those lines still count. The filters'
 * trees list them, and the drills go by them.
 */
export function useChartCategories() {
  return useQuery({
    queryKey: ["categories", { includeDeleted: true }],
    queryFn: listCategoriesWithDeleted,
  });
}
