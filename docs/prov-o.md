# PROV-O: JSON-LD, Turtle and N-Triples

PROV-JSON is fine for records that stay where they were written. Records that
are **shared** want an RDF format, because that is what the surrounding
ecosystem reads.

| Format | Write | Read | Use it for |
|---|---|---|---|
| `json-ld` | yes | yes | Interchange. The only RDF format that reads back. |
| `turtle` | yes | no | Reading by a human, loading into a triple store |
| `n-triples` | yes | no | Streaming and bulk import |

Turtle and N-Triples are write-only: reading them needs a real parser, and the
library has no runtime dependencies. Round-tripping through RDF means JSON-LD.

```typescript
const doc = new ProvDocument()
doc.addPrefix('ex', 'http://example.org/')
doc.entity('ex:report', { type: 'ex:Report', label: 'Q3 summary' })
doc.activity('ex:writing', { startTime: '2026-08-01T09:00:00Z' })
doc.wasGeneratedBy('ex:report', 'ex:writing', { time: '2026-08-01T11:00:00Z' })

const jsonLd = doc.serialize('json-ld')
const back = ProvDocument.deserialize(jsonLd, 'json-ld')
```

Both directions work, and so does crossing between formats — read PROV-JSON,
write JSON-LD, or the reverse.

## The shape

A `@context` of prefixes, and a flat top-level `@graph`:

```json
{
  "@context": {
    "prov": "http://www.w3.org/ns/prov#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",
    "xsd": "http://www.w3.org/2001/XMLSchema#",
    "ex": "http://example.org/"
  },
  "@graph": [
    {
      "@id": "ex:report",
      "@type": ["prov:Entity", "ex:Report"],
      "rdfs:label": "Q3 summary",
      "prov:wasGeneratedBy": { "@id": "ex:writing" },
      "prov:generatedAtTime": { "@value": "2026-08-01T11:00:00Z", "@type": "xsd:dateTime" }
    },
    {
      "@id": "ex:writing",
      "@type": "prov:Activity",
      "prov:startedAtTime": { "@value": "2026-08-01T09:00:00Z", "@type": "xsd:dateTime" }
    }
  ]
}
```

**There is no `@id` or `@type` beside the top-level `@graph`, and there must not
be.** Adding one turns the whole document into a *named* graph. An ordinary
parse then reads the wrapper instead of its contents — a document of sixty
statements yields three, and looks correct while doing it. There is a
conformance test asserting a plain single-graph parse sees everything, and a
second test that wraps the same document to show the count really does
collapse.

## How the model maps onto PROV-O

The mapping was taken from the reference implementation rather than from
memory. PROV-O is not simply PROV-JSON with different punctuation.

### Elements

| Model | PROV-O |
|---|---|
| entity | `prov:Entity` |
| activity | `prov:Activity` |
| agent | `prov:Agent` |
| bundle | `prov:Bundle`, as a nested named graph |

### Attributes

| Model | PROV-O |
|---|---|
| `type` | `rdf:type`, i.e. `@type` |
| `label` | `rdfs:label` |
| `location` | `prov:atLocation` |
| `role` | `prov:hadRole` |
| `value` | `prov:value` |
| `startTime` | `prov:startedAtTime` |
| `endTime` | `prov:endedAtTime` |

A `type` whose value can stand as an IRI — `ex:Dataset`, `prov:Collection` —
becomes an `@type`. A bare word like `Dataset` cannot be the object of
`rdf:type`, so it is written as a `prov:type` literal instead of as malformed
RDF. (The reference implementation emits it under `rdf:type` regardless.)

### Relations

| Model | PROV-O |
|---|---|
| `wasGeneratedBy` | `prov:wasGeneratedBy`, plus `prov:generatedAtTime` |
| `wasInvalidatedBy` | `prov:wasInvalidatedBy`, plus `prov:invalidatedAtTime` |
| `used` | `prov:used` |
| `wasDerivedFrom` | `prov:wasDerivedFrom` |
| `wasDerivedFrom` (`Revision`) | `prov:wasRevisionOf` **and** `prov:wasDerivedFrom` |
| `wasDerivedFrom` (`Quotation`) | `prov:wasQuotedFrom` **and** `prov:wasDerivedFrom` |
| `wasDerivedFrom` (`PrimarySource`) | `prov:hadPrimarySource` **and** `prov:wasDerivedFrom` |
| `wasAttributedTo` | `prov:wasAttributedTo` |
| `wasAssociatedWith` | `prov:wasAssociatedWith` |
| `actedOnBehalfOf` | `prov:actedOnBehalfOf` |
| `wasInformedBy` | `prov:wasInformedBy` |
| `hadMember` | `prov:hadMember` |

### Why a derivation subtype is written twice

`prov:wasRevisionOf` is a *subproperty* of `prov:wasDerivedFrom`, so a consumer
that does no reasoning sees no derivation at all if only the subtype is
written. The reference implementation is one such consumer — given
`prov:wasRevisionOf` alone it reports zero derivations, and given both it
reports one. They are different predicates, so writing both does not
double-count, unlike the qualified case below.

A subtype PROV-O does not name — `ex:Summarisation` — has no property of its
own, so it goes in the qualified node. Putting it on the entity as a type would
move it onto the wrong subject.

Reading treats the plain property, the subtype property and a qualified node
for the same pair as **one** statement, in whichever order the document lists
them.

## Qualified forms

A binary property says *that* one thing came from another. It cannot say when a
usage happened, which plan an association followed, or carry an attribute of
your own. PROV-O's qualified forms exist for that, and detail moves into one:

```json
{
  "@id": "ex:curation",
  "@type": "prov:Activity",
  "prov:qualifiedUsage": {
    "@type": "prov:Usage",
    "prov:entity": { "@id": "ex:raw" },
    "prov:atTime": { "@value": "2026-08-01T06:00:00Z", "@type": "xsd:dateTime" }
  }
}
```

When a qualified node is written, the binary property is **not** also written.
The qualified form entails it, and the reference implementation counts a
document asserting both as two separate statements — so a document with both
round-trips with its usages doubled. This is what the reference implementation
does too.

Reading is more forgiving than writing. A document that asserts both is read as
one statement, because documents in the wild legitimately do.

## Reading documents written by others

- **Inverse properties.** `prov:generated` on an activity states the same fact
  as `prov:wasGeneratedBy` on an entity. Both are read; only the forward form
  is written.
- **Times across nodes.** `prov:generatedAtTime` sits on the entity while the
  generation is often stated from the activity. Shortcuts are matched to their
  relations across the whole document, not node by node.
- **Subclasses.** A node typed only `prov:SoftwareAgent` is an agent;
  `prov:Person` and `prov:Organization` likewise. `prov:Collection`,
  `prov:Bundle` and `prov:Plan` imply an entity.
- **Unknown vocabulary.** Anything the model cannot interpret is kept exactly as
  it arrived, including nested blank-node structures, so it survives the round
  trip.
- **Nodes carrying only relations** declare no element. A subject is not a
  declaration.

## What is not covered

- **Compacted or expanded input beyond the shape above.** Full JSON-LD
  processing — remote contexts, `@container`, term definitions with types — is
  not implemented. Prefix maps and node objects are.
- **Reading Turtle or N-Triples.** Write-only, as above.
- **RDF-XML.** Optional when PROV-O output was planned, and not attempted. `rdflib` will convert
  Turtle to it in one line if a legacy system needs it.
- **TriG.** The Turtle-family syntax that *can* carry named graphs. Worth adding
  if bundles need to survive outside JSON-LD.

## Turtle and N-Triples

Same statements, different syntax. Both are derived from the same node graph
JSON-LD is built from, so the three cannot drift into describing a document
differently — a conformance test parses all three with `rdflib` and requires
the graphs to match.

```typescript
doc.serialize('turtle')
doc.serialize('n-triples')
```

```turtle
@prefix ex: <http://example.org/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

ex:report
    a prov:Entity, ex:Report ;
    rdfs:label "Q3 summary" ;
    prov:wasGeneratedBy ex:writing ;
    prov:generatedAtTime "2026-08-01T11:00:00Z"^^xsd:dateTime .
```

### Bundles are flattened

Neither syntax can express a named graph — that is TriG, not Turtle. A document
with bundles keeps **every statement**, but loses which bundle each came from.
Use JSON-LD where that matters. A conformance test pins the difference: the
same document is one graph in Turtle and two in JSON-LD.

### Identifiers without a declared prefix

`doc.entity('ex:d')` with no `addPrefix('ex', ...)` leaves `ex:d` unexpanded.
It is written as the IRI `ex:d`, which is what a JSON-LD reader makes of it
too, so all three formats agree. Declare the prefix to get a real namespace.

## Checking your output

The conformance suite parses everything this writes with `rdflib`.
[conformance.md](conformance.md#the-oracle) gives the install command for the
reference implementation. Then run `npm test`.
