export declare const FAILED_VIEW: string;
export declare const MARK: string;
export declare function reportFailedViews(args: [selector: string, mark: string]): void;
export declare function watchFailedViews(
  page: import('playwright-core').Page,
  errors: string[],
): Promise<void>;
