// Fails when a vitest run (its JSON report) skipped a test or ran fewer files than it should:
//   node check-none-skipped.mjs <report.json> <files>
import { readFileSync } from 'node:fs';

const [report, files] = process.argv.slice(2);
const { testResults, numPendingTests, numTodoTests } = JSON.parse(readFileSync(report, 'utf8'));
const skipped = testResults.flatMap(({ assertionResults }) =>
  assertionResults.filter(({ status }) => status !== 'passed' && status !== 'failed'),
);

for (const { fullName } of skipped) console.log(`skipped: ${fullName}`);
if (skipped.length || numPendingTests || numTodoTests || testResults.length < Number(files)) {
  console.log(
    `::error title=Tests were skipped::${skipped.length} skipped, ${testResults.length} of ${files} files ran.`,
  );
  process.exit(1);
}
console.log(`${testResults.length} files ran, none of their tests skipped.`);
