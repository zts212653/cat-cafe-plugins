/** Node has it since 22.13. The types we build with are older. */
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string);
    prepare(sql: string): { run(...values: (string | number)[]): unknown };
    close(): void;
  }
}
