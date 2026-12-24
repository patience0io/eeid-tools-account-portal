const CHALLENGE = 'challenge';
const LIMIT = 'limit';
const PASSWORD_REQUEST = 'password-request';
const status = (error) => error?.statusCode;

/** Email codes, password requests and rate limits. Writes use ETags so parallel requests cannot slip past a limit. */
export function createStore(table) {
    const find = (partition, row) => table.getEntity(partition, row).catch((error) => {
        if (status(error) === 404) return null;
        throw error;
    });

    return {
        async saveChallenge(oid, { address, from, salt, hash, attempts, expires }) {
            await table.upsertEntity({
                partitionKey: CHALLENGE, rowKey: oid, address, from, salt, hash, attempts, expires: String(expires),
            }, 'Replace');
        },

        async readChallenge(oid) {
            const entity = await find(CHALLENGE, oid);
            return entity && { ...entity, expires: Number(entity.expires) };
        },

        async countAttempt(oid, challenge, attempts) {
            try {
                await table.updateEntity({ partitionKey: CHALLENGE, rowKey: oid, attempts }, 'Merge', { etag: challenge.etag });
                return true;
            } catch (error) {
                if (status(error) === 412 || status(error) === 404) return false;
                throw error;
            }
        },

        async deleteChallenge(oid) {
            await table.deleteEntity(CHALLENGE, oid).catch((error) => {
                if (status(error) !== 404) throw error;
            });
        },

        async readPasswordRequest(oid, now) {
            const entity = await find(PASSWORD_REQUEST, oid);
            return entity && Number(entity.expires) > now ? { reference: entity.reference, requested: entity.requested } : null;
        },

        /** False if another request got there first. */
        async savePasswordRequest(oid, { reference, requested, expires }, now) {
            const current = await find(PASSWORD_REQUEST, oid);
            if (current && Number(current.expires) > now) return false;
            const entity = { partitionKey: PASSWORD_REQUEST, rowKey: oid, reference, requested, expires: String(expires) };
            try {
                await (current ? table.updateEntity(entity, 'Replace', { etag: current.etag }) : table.createEntity(entity));
                return true;
            } catch (error) {
                if ((current ? [404, 412] : [409]).includes(status(error))) return false;
                throw error;
            }
        },

        async deletePasswordRequest(oid) {
            await table.deleteEntity(PASSWORD_REQUEST, oid).catch((error) => {
                if (status(error) !== 404) throw error;
            });
        },

        /** True if this use is within the limit. Repeated write conflicts count as over it. */
        async consume(key, { max, windowMs }, now) {
            for (let tries = 0; tries < 4; tries += 1) {
                const entity = await find(LIMIT, key);
                const active = entity && Number(entity.expires) > now;
                if (active && entity.count >= max) return false;
                const next = {
                    partitionKey: LIMIT,
                    rowKey: key,
                    count: active ? entity.count + 1 : 1,
                    expires: active ? entity.expires : String(now + windowMs),
                };
                try {
                    await (entity
                        ? table.updateEntity(next, 'Replace', { etag: entity.etag })
                        : table.createEntity(next));
                    return true;
                } catch (error) {
                    // The row changed or was purged. A 404 on create means the table itself is missing.
                    if (!(entity ? [404, 412] : [409]).includes(status(error))) throw error;
                }
            }
            return false;
        },

        async purge(now) {
            let removed = 0;
            for await (const entity of table.listEntities({ queryOptions: { select: ['partitionKey', 'rowKey', 'expires'] } })) {
                if (Number(entity.expires) > now) continue;
                // Skip a row that was renewed since it was listed.
                await table.deleteEntity(entity.partitionKey, entity.rowKey, { etag: entity.etag }).catch((error) => {
                    if (![404, 412].includes(status(error))) throw error;
                });
                removed += 1;
            }
            return removed;
        },
    };
}
