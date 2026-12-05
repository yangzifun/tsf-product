---
description: "TSF sidebar branding and the static shield constellation on the home page."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-brand-tsf

English | [中文](README.zh.md)

## Summary

This package supplies the TSF product brand: the shield-and-network sidebar mark and name, plus a static shield constellation on the blank home. The shipped TSF Web composition loads it by default and registers it in every build profile. The hero mark stays on its declaring fallback. The decoration is static SVG; it owns no canvas resources and adds no model requests.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The shipped TSF Web composition already mounts this plugin. No extra installation or enablement is needed; the sidebar artwork and the home decoration register in every build profile because the product owns its brand.

### Mounting the brand

Unlike the upstream official brand package, no `DSH_CLIENT_BUILD_PROFILE` gate applies: the TSF mark, name, and hero frame register unconditionally. The conversation hero-mark slot stays on the fallback declared by `dsh-client-ui-conversation`.

### Home decoration

While the blank home is shown, a faint shield-and-network constellation paints below the Conversation content. The artwork is static inline SVG themed through the host ink variables; it takes neither focus nor pointer events and never animates, so reduced-motion preference needs no special handling. Leaving the blank home unmounts the artwork.

### Replacing the brand

A deployment with its own identity leaves this package out and composes another package that occupies the sidebar slots and the `conversation.hero.frame` layer — and the hero-mark slot, which this package leaves on its fallback. Occupying a slot is the only composition route; the artwork identity is not configurable.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The two sidebar occupants install as one declaration-aware registration set: nested `ctx.slots.inject()` calls wait on the sidebar declaration, so the set works whether this row activates before or after the declarer, withdraws both occupants when the declaration collapses, and leaves no partial brand mix during HMR. The independent `conversation.hero.frame` layer waits for its declaration through `ctx.slots.inject()`. While `hero` is true it paints the static SVG at negative `z-index`, which the frame contract places above the Conversation background and below all Conversation content. It never changes the composer or conversation state. The browser half is [`src/client/index.ts`](src/client/index.ts); the node half is an empty Loader seat. The browser title is a build-environment concern (`DSH_CLIENT_TITLE`), outside the slot system.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the brand surface is not enough. They move from the slots this package occupies to the shell that renders them.

- [ui-sidebar](../ui-sidebar/README.md) — declares `sidebar.brand.mark` and `sidebar.brand.name` and renders their fallbacks.
- [ui-conversation](../ui-conversation/README.md) — declares `conversation.hero.brand.mark` in the hero and the `conversation.hero.frame` layer this package occupies.
- [Web client architecture](../../../docs/subsystems/web-client.md) — how browser plugin rows load and register slots.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package contributes browser presentation only; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define how brand presentation is supplied. They are current package constraints, not a brand-design comparison or a task backlog.

- **One occupant set** — alternative presentation belongs in another Cordis package occupying the same slots.
- **Static artwork only** — the upstream click-triggered whale playback is intentionally not carried over; the home decoration never animates.
- **The browser title is independent** — `DSH_CLIENT_TITLE` selects title text at build time rather than through a UI slot.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
