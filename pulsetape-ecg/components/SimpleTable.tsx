import { clsx } from 'clsx';
import { uniqueId } from 'es-toolkit/compat';
import { useRef } from 'react';
import { Table, TableBody, TableData, TableHead, TableHeader, TableRow } from './vendor/gluestack/table';

export const SimpleTable = ({
    keyValuePairs,
    headerRow = ['Key', 'Value'],
    hideHeaderRow = false,
    classNames = {},
}: {
    headerRow?: [string, string];
    hideHeaderRow?: boolean;
    keyValuePairs: Record<string, string | number | undefined | null>;
    classNames?: {
        keys?: string;
        values?: string;
        rows?: string;
    };
}) => {
    const tableId = useRef(uniqueId());
    return (
        <Table className="w-full">
            {!hideHeaderRow && (
                <TableHeader>
                    <TableRow className={clsx('flex flex-row', classNames.rows)}>
                        <TableHead className={classNames.keys}>{headerRow[0]}</TableHead>
                        <TableHead className={classNames.values}>{headerRow[1]}</TableHead>
                    </TableRow>
                </TableHeader>
            )}
            <TableBody>
                {Object.entries(keyValuePairs).map(([key, value]) => (
                    <TableRow key={`${tableId.current}-${key}`} className={clsx('flex flex-row', classNames.rows)}>
                        <TableData className={classNames.keys}>{key}</TableData>
                        <TableData className={classNames.values}>{value}</TableData>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    );
};
