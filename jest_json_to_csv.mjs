// @ts-check
import { readFileSync, writeFileSync } from 'fs';
import { parseArgs } from 'node:util';
import * as path from 'path';

const args = parseArgs({
    args: process.argv.slice(2),
    options: {
        jestJsonPath: {
            type: 'string',
            short: 'i',
            default: './artifacts/jest_output.json',
        },
        outPath: {
            type: 'string',
            short: 'o',
            default: './artifacts/mobile_test_report.csv',
        },
    },
});

/**
 * Parses JSON output from jest, and generates a spreadsheet in the same format
 * as we use for the backend tests
 *
 * CSV Format:
 *
 * ```md
 * node_id | requirements | doc_string | status
 *   ---   |     ---      |     ---    |   ---
 * ```
 */
const generateCSV = () => {
    try {
        /**
         * @type {import('./pulsetape-ecg/node_modules/@jest/test-result').FormattedTestResults} FormattedTestResults
         */
        const testResults = JSON.parse(readFileSync(args.values.jestJsonPath, { encoding: 'utf-8' }).toString());

        const csvRows = ['node_id,requirements,doc_string,status'];
        let invalidResults = false;

        testResults.testResults.forEach((testSuite) => {
            testSuite.assertionResults.forEach((test) => {
                // Get just the filename (not full path)
                const fileName = path.basename(testSuite.name);
                const [testTitle, testMetadataString] = test.title.split('|');

                const nodeId = `${fileName}::${testTitle}`;

                // Extract various details out of the test name
                // Each piece of metadata should be wrapped in `<>`
                // Supported:
                //      <REQ: A,B,C>
                //      <DOC: my string>
                /** @type {string[]} */
                const requirements = [];
                let docString = '';
                if (testMetadataString) {
                    const metadataParts = testMetadataString.split('<').map((part) => part.replace('>', '').trim());
                    metadataParts.forEach((part) => {
                        if (part.startsWith('REQ:')) {
                            for (let reqText of part.replace('REQ:', '').trim().split(',')) {
                                reqText = reqText.trim();
                                if (reqText !== 'NA' && /^REQ-\d+-\d+$/.test(reqText) !== true) {
                                    console.warn(`Invalid requirement text: ${reqText}`);
                                    invalidResults = true;
                                    continue;
                                }
                                requirements.push(reqText);
                            }
                        } else if (part.startsWith('DOC:')) {
                            docString = part.replace('DOC:', '').trim();
                        }
                    });
                }
                if (requirements.length === 0) {
                    requirements.push('NA');
                }

                const status = test.status;

                /**
                 * Escape CSV values that contain commas or quotes
                 * @param {string} value
                 */
                const escapeCsvValue = (value) => {
                    const stringValue = String(value || '');
                    if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
                        return `"${stringValue.replace(/"/g, '""')}"`;
                    }
                    return stringValue;
                };

                csvRows.push(
                    [
                        escapeCsvValue(nodeId),
                        escapeCsvValue(JSON.stringify(requirements)),
                        escapeCsvValue(docString),
                        escapeCsvValue(status),
                    ].join(','),
                );
            });
        });

        if (invalidResults) {
            console.error('Invalid test results.');
            process.exit(1);
        }

        const csvContent = csvRows.join('\n');
        writeFileSync(args.values.outPath, csvContent, { encoding: 'utf-8' });
        console.log(`✅ CSV generated successfully at: ${args.values.outPath}`);
    } catch (err) {
        console.error(`❌ Unable to read or parse Jest JSON results at path: ${args.values.jestJsonPath}`);
        process.exit(1);
    }
};

generateCSV();
