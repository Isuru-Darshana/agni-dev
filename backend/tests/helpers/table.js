// A stand-in for the DynamoDB table. It keeps items in memory and checks the same conditions, so the tests use the real store.
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, QueryCommand, GetCommand, PutCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');

function makeTable() {
  const mock = mockClient(DynamoDBDocumentClient);
  const items = new Map();
  const keyOf = ({ pk, sk }) => `${pk}|${sk}`;
  const passes = ({ Item, ConditionExpression, ExpressionAttributeValues: values = {} }) => {
    if (ConditionExpression === undefined) return true;
    const old = items.get(keyOf(Item));
    if (ConditionExpression === 'attribute_not_exists(pk)') return !old;
    if (ConditionExpression === 'savedAt = :savedAt') return Boolean(old) && old.savedAt === values[':savedAt'];
    throw new Error(`Unexpected condition: ${ConditionExpression}`);
  };
  const fail = name => { throw Object.assign(new Error(name), { name }); };

  function start() {
    mock.reset();
    items.clear();
    mock.on(QueryCommand).callsFake(({ ExpressionAttributeValues, ScanIndexForward = true, Limit = 1000 }) => {
      const found = [...items.values()].filter(item => item.pk === ExpressionAttributeValues[':pk']).sort((a, b) => a.sk.localeCompare(b.sk));
      return { Items: (ScanIndexForward ? found : found.reverse()).slice(0, Limit) };
    });
    mock.on(GetCommand).callsFake(({ Key }) => ({ Item: items.get(keyOf(Key)) }));
    mock.on(PutCommand).callsFake(input => {
      if (!passes(input)) fail('ConditionalCheckFailedException');
      items.set(keyOf(input.Item), input.Item);
      return {};
    });
    mock.on(TransactWriteCommand).callsFake(({ TransactItems }) => {
      if (!TransactItems.every(({ Put }) => passes(Put))) fail('TransactionCanceledException');
      TransactItems.forEach(({ Put }) => items.set(keyOf(Put.Item), Put.Item));
      return {};
    });
  }
  return { mock, items, start };
}

module.exports = { makeTable };
