// AGNI GUARD - what people add: structure additions, node positions and responses. One DynamoDB table.
//   pk STRUCTURE              sk REGION#<id>, VILLAGE#<id>, SITE#<code> or NODE#<code>#<node>
//   pk STRUCTURE              sk CONTACT#<code>          the phone number of a site's contact
//   pk POSITION               sk <code>#<node>           the position in use. The central node has "central" as its number
//   pk POSITION#<code>#<node> sk <time>#<random>         every position that was saved
//   pk RESPONSE#<code>        sk <time>#<random>         every response
//   pk SEEN                   sk <user>                  when an account last signed in
//   pk ACCESS                 sk <time>#<random>         every change to what an account may do
// Nothing here deletes. Only the position in use, a contact and the last sign-in are ever replaced.
const { randomUUID } = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, GetCommand, PutCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');

const NEWEST = 100;
const IS_NEW = 'attribute_not_exists(pk)';

function createStore(table, region) {
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
  const query = (pk, more) => new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk }, ...more });

  async function readAll(pk) {
    const items = [];
    let from;
    do {
      const page = await client.send(query(pk, { ExclusiveStartKey: from }));
      items.push(...page.Items);
      from = page.LastEvaluatedKey;
    } while (from);
    return items;
  }
  const readNewest = async pk => (await client.send(query(pk, { ScanIndexForward: false, Limit: NEWEST }))).Items;

  // Returns false when the condition is not met
  async function write(command, refusal) {
    try {
      await client.send(command);
      return true;
    } catch (error) {
      if (error.name === refusal) return false;
      throw error;
    }
  }
  const putNew = Item => write(new PutCommand({ TableName: table, Item, ConditionExpression: IS_NEW }), 'ConditionalCheckFailedException');

  const replace = async Item => {
    await client.send(new PutCommand({ TableName: table, Item }));
    return true;
  };

  return {
    additions: () => readAll('STRUCTURE'),
    positions: () => readAll('POSITION'),
    addRegion: item => putNew({ ...item, type: 'REGION', pk: 'STRUCTURE', sk: `REGION#${item.id}` }),
    addVillage: item => putNew({ ...item, type: 'VILLAGE', pk: 'STRUCTURE', sk: `VILLAGE#${item.id}` }),
    addSite: item => putNew({ ...item, type: 'SITE', pk: 'STRUCTURE', sk: `SITE#${item.code}` }),
    addNode: item => putNew({ ...item, type: 'NODE', pk: 'STRUCTURE', sk: `NODE#${item.site}#${item.node}` }),

    setContact: item => replace({ ...item, type: 'CONTACT', pk: 'STRUCTURE', sk: `CONTACT#${item.site}` }),

    signIns: () => readAll('SEEN'),
    markSignIn: (user, time) => replace({ pk: 'SEEN', sk: user, user, time }),
    addAccessChange: entry => putNew({ ...entry, pk: 'ACCESS', sk: `${entry.time}#${randomUUID()}` }),

    async position(site, node) {
      const { Item } = await client.send(new GetCommand({ TableName: table, Key: { pk: 'POSITION', sk: `${site}#${node}` }, ConsistentRead: true }));
      return Item || null;
    },
    positionHistory: (site, node) => readNewest(`POSITION#${site}#${node}`),
    // Saves the position and its log entry together, and only if nobody saved another one since previous was read
    savePosition(entry, previous) {
      const { site, node, savedAt } = entry;
      const condition = previous ? { ConditionExpression: 'savedAt = :savedAt', ExpressionAttributeValues: { ':savedAt': previous.savedAt } } : { ConditionExpression: IS_NEW };
      return write(new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: table, Item: { ...entry, pk: 'POSITION', sk: `${site}#${node}` }, ...condition } },
          { Put: { TableName: table, Item: { ...entry, pk: `POSITION#${site}#${node}`, sk: `${savedAt}#${randomUUID()}` }, ConditionExpression: IS_NEW } }
        ]
      }), 'TransactionCanceledException');
    },

    responses: site => readNewest(`RESPONSE#${site}`),
    addResponse: entry => putNew({ ...entry, pk: `RESPONSE#${entry.site}`, sk: `${entry.time}#${randomUUID()}` })
  };
}

module.exports = { createStore };
