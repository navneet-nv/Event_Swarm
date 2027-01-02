/**
 * For lists that visitors, teams or judges change at any moment. What was shown half a minute ago is not
 * good enough there, so each look at the page asks again, and an open page asks by itself.
 */
export const FROM_OTHERS = { staleTime: 0, refetchInterval: 15_000 };
