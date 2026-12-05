# Namespaces

## Currently used namespaces

Namespaces are stored as append-only records. `namespaceHomeV1` and
`namespaceConfigV1` are magic namespaces: their latest matching record is used
as the effective value. A home or namespace configuration change is therefore
an appended record, not an in-place update.

Supported namespace field types are `datetime-local`, `number`, and `text`.
Magic namespace records use one physical namespace and identify the target
namespace with a `"namespace"` field.

### namespaceHomeV1s

```json
{
  "config": [
    {
      "namespace": "merkiV1",
      "name": "📐merki"
    },
    {
      "namespace": "hranoprovodV1",
      "name": "🥦hranoprovod-cli"
    },
    {
      "namespace": "fastingV1",
      "name": "⏱️eat-fast"
    },
    {
      "namespace": "ledgerV1",
      "name": "💸ledger"
    },
    {
      "namespace": "$config",
      "name": "Config"
    }
  ]
}
```

`$config` is a special pseudo-namespace used by the Home screen. It opens the
application Config screen and is not a stored namespace.

### namespaceConfigV1 — merkiV1

```json
{
  "namespace": "merkiV1",
  "config": [
    {
      "name": "ts",
      "type": "datetime-local",
      "required": true
    },
    {
      "name": "what",
      "type": "text",
      "required": true
    },
    {
      "name": "qty",
      "type": "number",
      "required": true
    },
    {
      "name": "label",
      "type": "text",
      "required": false
    }
  ]
}
```

### namespaceConfigV1 — hranoprovodV1

```json
{
  "namespace": "hranoprovodV1",
  "config": [
    {
      "name": "ts",
      "type": "datetime-local",
      "required": true
    },
    {
      "name": "food",
      "type": "text",
      "required": true
    },
    {
      "name": "qty",
      "type": "number",
      "required": true
    }
  ]
}
```

### namespaceConfigV1 — ledgerV1

```json
{
  "namespace": "ledgerV1",
  "config": [
    {
      "name": "ts",
      "type": "datetime-local",
      "required": true
    },
    {
      "name": "what",
      "type": "text",
      "required": true
    },
    {
      "name": "cents",
      "type": "number",
      "required": true
    },
    {
      "name": "label",
      "type": "text",
      "required": false
    }
  ]
}
```

### namespaceConfigV1 — fastingV1

```json
{
  "namespace": "fastingV1",
  "config": [
    {
      "name": "ts",
      "type": "datetime-local",
      "required": true
    },
    {
      "name": "action",
      "type": "text",
      "required": true
    }
  ]
}
```