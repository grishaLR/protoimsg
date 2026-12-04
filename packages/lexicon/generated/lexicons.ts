/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { LexiconDoc, Lexicons } from '@atproto/lexicon';

export const schemaDict = {
  AppProtoimsgChatAllowlist: {
    lexicon: 1,
    id: 'app.protoimsg.chat.allowlist',
    defs: {
      main: {
        type: 'record',
        description:
          "An allowlist entry for a room. When the room has allowlistEnabled, only allowlisted users can send messages. Lives in the room owner/mod's repo.",
        key: 'tid',
        record: {
          type: 'object',
          required: ['room', 'subject', 'createdAt'],
          properties: {
            room: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the room the allowlist entry applies to.',
            },
            subject: {
              type: 'string',
              format: 'did',
              description: 'DID of the allowlisted user.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of allowlist entry creation.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatAuthVerify: {
    lexicon: 1,
    id: 'app.protoimsg.chat.authVerify',
    defs: {
      main: {
        type: 'record',
        description:
          'Ephemeral challenge-response auth record. Client writes this to prove PDS write access during login, server verifies the nonce, then client deletes it immediately.',
        key: 'tid',
        record: {
          type: 'object',
          required: ['nonce', 'createdAt'],
          properties: {
            nonce: {
              type: 'string',
              description: 'Server-issued challenge nonce to prove write access.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'When this verification record was created.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatBan: {
    lexicon: 1,
    id: 'app.protoimsg.chat.ban',
    defs: {
      main: {
        type: 'record',
        description: "A ban issued by a room owner or moderator. Lives in the issuer's repo.",
        key: 'tid',
        record: {
          type: 'object',
          required: ['room', 'subject', 'createdAt'],
          properties: {
            room: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the room the ban applies to.',
            },
            subject: {
              type: 'string',
              format: 'did',
              description: 'DID of the banned user.',
            },
            reason: {
              type: 'string',
              maxLength: 300,
              description: 'Reason for the ban.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of ban.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatChannel: {
    lexicon: 1,
    id: 'app.protoimsg.chat.channel',
    defs: {
      main: {
        type: 'record',
        description: 'A channel within a chat room. Created by the room owner.',
        key: 'tid',
        record: {
          type: 'object',
          required: ['room', 'name', 'createdAt'],
          properties: {
            room: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the room this channel belongs to.',
            },
            name: {
              type: 'string',
              maxLength: 100,
              description: 'Display name for the channel.',
            },
            description: {
              type: 'string',
              maxLength: 500,
              description: 'What the channel is about.',
            },
            position: {
              type: 'integer',
              minimum: 0,
              description: 'Sort position within the room. Lower numbers appear first.',
            },
            postPolicy: {
              type: 'string',
              knownValues: ['everyone', 'owner', 'moderators'],
              description: 'Who can post messages in this channel.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of channel creation.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatCommunity: {
    lexicon: 1,
    id: 'app.protoimsg.chat.community',
    defs: {
      main: {
        type: 'record',
        description: "The user's community list. Portable across any app implementing the Lexicon.",
        key: 'literal:self',
        record: {
          type: 'object',
          required: ['groups'],
          properties: {
            groups: {
              type: 'array',
              description: "Named groups of community members, like AIM's buddy list categories.",
              maxLength: 50,
              items: {
                type: 'ref',
                ref: 'lex:app.protoimsg.chat.community#communityGroup',
              },
            },
          },
        },
      },
      communityGroup: {
        type: 'object',
        description: 'A named group of community members.',
        required: ['name', 'members'],
        properties: {
          name: {
            type: 'string',
            maxLength: 100,
            description: 'Group label.',
          },
          isInnerCircle: {
            type: 'boolean',
            default: false,
            description: 'Whether this is an inner circle group for presence visibility.',
          },
          members: {
            type: 'array',
            maxLength: 500,
            description: 'DIDs of group members.',
            items: {
              type: 'ref',
              ref: 'lex:app.protoimsg.chat.community#communityMember',
            },
          },
        },
      },
      communityMember: {
        type: 'object',
        description: 'A member in a community group.',
        required: ['did', 'addedAt'],
        properties: {
          did: {
            type: 'string',
            format: 'did',
            description: "The member's DID.",
          },
          addedAt: {
            type: 'string',
            format: 'datetime',
            description: 'When this member was added.',
          },
        },
      },
    },
  },
  AppProtoimsgChatMessage: {
    lexicon: 1,
    id: 'app.protoimsg.chat.message',
    defs: {
      main: {
        type: 'record',
        description: "A chat message. Lives in the sender's repo, points to a channel.",
        key: 'tid',
        record: {
          type: 'object',
          required: ['channel', 'text', 'createdAt'],
          properties: {
            channel: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the channel record this message belongs to.',
            },
            text: {
              type: 'string',
              maxLength: 3000,
              maxGraphemes: 1000,
              description: 'Message text content.',
            },
            facets: {
              type: 'array',
              description:
                'Rich text annotations (mentions, links, tags, formatting). Extends the Bluesky facet convention with additional formatting features.',
              items: {
                type: 'ref',
                ref: 'lex:app.protoimsg.chat.message#richTextFacet',
              },
            },
            reply: {
              type: 'ref',
              ref: 'lex:app.protoimsg.chat.message#replyRef',
              description: 'Structured reply reference for threading.',
            },
            embed: {
              type: 'union',
              refs: [
                'lex:app.protoimsg.chat.message#imageEmbed',
                'lex:app.protoimsg.chat.message#videoEmbed',
                'lex:app.protoimsg.chat.message#externalEmbed',
              ],
              description: 'Embedded media or link card.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of message creation.',
            },
          },
        },
      },
      replyRef: {
        type: 'object',
        description:
          'Thread reply reference with root and parent for efficient deep thread traversal.',
        required: ['root', 'parent'],
        properties: {
          root: {
            type: 'string',
            format: 'at-uri',
            description: 'AT-URI of the root message in the thread.',
          },
          parent: {
            type: 'string',
            format: 'at-uri',
            description: 'AT-URI of the direct parent message being replied to.',
          },
        },
      },
      imageEmbed: {
        type: 'object',
        description: 'Embedded images.',
        required: ['images'],
        properties: {
          images: {
            type: 'array',
            maxLength: 4,
            items: {
              type: 'ref',
              ref: 'lex:app.protoimsg.chat.message#imageItem',
            },
          },
        },
      },
      imageItem: {
        type: 'object',
        description: 'A single embedded image.',
        required: ['image', 'alt'],
        properties: {
          image: {
            type: 'blob',
            accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
            maxSize: 1000000,
            description: 'Image blob reference.',
          },
          alt: {
            type: 'string',
            maxLength: 2000,
            description: 'Alt text for accessibility.',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:app.protoimsg.chat.message#aspectRatio',
          },
        },
      },
      videoEmbed: {
        type: 'object',
        description: 'Embedded video.',
        required: ['video'],
        properties: {
          video: {
            type: 'blob',
            accept: ['video/mp4', 'video/webm'],
            maxSize: 50000000,
            description: 'Video blob reference.',
          },
          alt: {
            type: 'string',
            maxLength: 2000,
            description: 'Alt text for accessibility.',
          },
          thumbnail: {
            type: 'blob',
            accept: ['image/png', 'image/jpeg'],
            maxSize: 1000000,
            description: 'Video thumbnail image.',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:app.protoimsg.chat.message#aspectRatio',
          },
        },
      },
      externalEmbed: {
        type: 'object',
        description: 'External link card.',
        required: ['uri', 'title'],
        properties: {
          uri: {
            type: 'string',
            format: 'uri',
            description: 'URL of the external content.',
          },
          title: {
            type: 'string',
            maxLength: 300,
            description: 'Title of the external content.',
          },
          description: {
            type: 'string',
            maxLength: 1000,
            description: 'Description or summary.',
          },
          thumb: {
            type: 'blob',
            accept: ['image/png', 'image/jpeg'],
            maxSize: 1000000,
            description: 'Thumbnail image for the link card.',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        description: 'Width and height for layout before media loads.',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
            minimum: 1,
          },
          height: {
            type: 'integer',
            minimum: 1,
          },
        },
      },
      richTextFacet: {
        type: 'object',
        description: 'Annotation of a sub-string within rich text.',
        required: ['index', 'features'],
        properties: {
          index: {
            type: 'ref',
            ref: 'lex:app.protoimsg.chat.message#byteSlice',
          },
          features: {
            type: 'array',
            items: {
              type: 'union',
              refs: [
                'lex:app.protoimsg.chat.message#mention',
                'lex:app.protoimsg.chat.message#link',
                'lex:app.protoimsg.chat.message#tag',
                'lex:app.protoimsg.chat.message#bold',
                'lex:app.protoimsg.chat.message#italic',
                'lex:app.protoimsg.chat.message#strikethrough',
                'lex:app.protoimsg.chat.message#codeInline',
                'lex:app.protoimsg.chat.message#codeBlock',
                'lex:app.protoimsg.chat.message#blockquote',
              ],
            },
          },
        },
      },
      byteSlice: {
        type: 'object',
        description:
          'Specifies the sub-string range a facet feature applies to. Start index is inclusive, end index is exclusive. Indices are zero-indexed, counting bytes of the UTF-8 encoded text.',
        required: ['byteStart', 'byteEnd'],
        properties: {
          byteStart: {
            type: 'integer',
            minimum: 0,
          },
          byteEnd: {
            type: 'integer',
            minimum: 0,
          },
        },
      },
      mention: {
        type: 'object',
        description:
          "Facet feature for mention of another account. The text is usually a handle, including a '@' prefix, but the facet reference is a DID.",
        required: ['did'],
        properties: {
          did: {
            type: 'string',
            format: 'did',
          },
        },
      },
      link: {
        type: 'object',
        description:
          'Facet feature for a URL. The text URL may have been simplified or truncated, but the facet reference should be a complete URL.',
        required: ['uri'],
        properties: {
          uri: {
            type: 'string',
            format: 'uri',
          },
        },
      },
      tag: {
        type: 'object',
        description:
          "Facet feature for a hashtag. The text usually includes a '#' prefix, but the facet reference should not.",
        required: ['tag'],
        properties: {
          tag: {
            type: 'string',
            maxLength: 640,
            maxGraphemes: 64,
          },
        },
      },
      bold: {
        type: 'object',
        description: 'Facet feature for bold text.',
        properties: {},
      },
      italic: {
        type: 'object',
        description: 'Facet feature for italic text.',
        properties: {},
      },
      strikethrough: {
        type: 'object',
        description: 'Facet feature for strikethrough text.',
        properties: {},
      },
      codeInline: {
        type: 'object',
        description: 'Facet feature for inline code.',
        properties: {},
      },
      codeBlock: {
        type: 'object',
        description: 'Facet feature for a code block. The text contains the code content.',
        properties: {
          lang: {
            type: 'string',
            maxLength: 50,
            description: 'Programming language for syntax highlighting.',
          },
        },
      },
      blockquote: {
        type: 'object',
        description: 'Facet feature for a block quotation.',
        properties: {},
      },
    },
  },
  AppProtoimsgChatPoll: {
    lexicon: 1,
    id: 'app.protoimsg.chat.poll',
    defs: {
      main: {
        type: 'record',
        description: "A poll within a chat channel. Lives in the creator's repo.",
        key: 'tid',
        record: {
          type: 'object',
          required: ['channel', 'question', 'options', 'createdAt'],
          properties: {
            channel: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the channel this poll belongs to.',
            },
            question: {
              type: 'string',
              maxLength: 200,
              description: 'The poll question.',
            },
            options: {
              type: 'array',
              minLength: 2,
              maxLength: 10,
              description: 'Poll answer options.',
              items: {
                type: 'string',
                maxLength: 100,
              },
            },
            allowMultiple: {
              type: 'boolean',
              default: false,
              description: 'Whether voters can select multiple options.',
            },
            expiresAt: {
              type: 'string',
              format: 'datetime',
              description: 'When the poll closes. Omit for no expiry.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of poll creation.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatRole: {
    lexicon: 1,
    id: 'app.protoimsg.chat.role',
    defs: {
      main: {
        type: 'record',
        description: 'Assign a moderator role to a user for a specific room.',
        key: 'tid',
        record: {
          type: 'object',
          required: ['room', 'subject', 'role', 'createdAt'],
          properties: {
            room: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the room.',
            },
            subject: {
              type: 'string',
              format: 'did',
              description: 'DID of the user being assigned the role.',
            },
            role: {
              type: 'string',
              knownValues: ['moderator', 'owner'],
              description: 'The role being assigned.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of role assignment.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgChatRoom: {
    lexicon: 1,
    id: 'app.protoimsg.chat.room',
    defs: {
      main: {
        type: 'record',
        description: 'Declares a chat room. Created by whoever starts the room.',
        key: 'tid',
        record: {
          type: 'object',
          required: ['name', 'topic', 'purpose', 'createdAt'],
          properties: {
            name: {
              type: 'string',
              maxLength: 100,
              description: 'Display name for the room.',
            },
            topic: {
              type: 'string',
              maxLength: 200,
              description: 'Room topic for sorting, filtering, and discovery.',
            },
            description: {
              type: 'string',
              maxLength: 500,
              description: 'What the room is about.',
            },
            purpose: {
              type: 'string',
              knownValues: ['discussion', 'event', 'community', 'support'],
              description: 'Room purpose categorization.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of room creation.',
            },
            category: {
              type: 'string',
              maxLength: 50,
              description:
                'Broad category for room discovery (e.g., music, tech, gaming). Lowercased.',
            },
            settings: {
              type: 'ref',
              ref: 'lex:app.protoimsg.chat.room#roomSettings',
            },
          },
        },
      },
      roomSettings: {
        type: 'object',
        description: 'Configurable room settings.',
        properties: {
          visibility: {
            type: 'string',
            knownValues: ['public', 'unlisted', 'private'],
            default: 'public',
            description:
              'Room discoverability. public = listed in directory, unlisted = link only, private = invite only.',
          },
          minAccountAgeDays: {
            type: 'integer',
            minimum: 0,
            default: 0,
            description: 'Minimum atproto account age in days to participate.',
          },
          slowModeSeconds: {
            type: 'integer',
            minimum: 0,
            default: 0,
            description: 'Minimum seconds between messages per user. 0 = disabled.',
          },
          allowlistEnabled: {
            type: 'boolean',
            default: false,
            description: 'When true, only users on the room allowlist can send messages.',
          },
        },
      },
    },
  },
  AppProtoimsgChatVote: {
    lexicon: 1,
    id: 'app.protoimsg.chat.vote',
    defs: {
      main: {
        type: 'record',
        description: "A vote on a poll. Lives in the voter's repo.",
        key: 'tid',
        record: {
          type: 'object',
          required: ['poll', 'selectedOptions', 'createdAt'],
          properties: {
            poll: {
              type: 'string',
              format: 'at-uri',
              description: 'AT-URI of the poll being voted on.',
            },
            selectedOptions: {
              type: 'array',
              description: 'Indices of selected options (0-based).',
              maxLength: 10,
              items: {
                type: 'integer',
                minimum: 0,
              },
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
              description: 'Timestamp of vote.',
            },
          },
        },
      },
    },
  },
  AppProtoimsgTownCollection: {
    lexicon: 1,
    id: 'app.protoimsg.town.collection',
    defs: {
      main: {
        type: 'record',
        description:
          "What you've collected in proto town's district shops, to place in your home and yard. One record, key 'self'. Public, like every record: it holds item ids only (the art is the app's).",
        key: 'literal:self',
        record: {
          type: 'object',
          required: ['items', 'updatedAt'],
          properties: {
            items: {
              type: 'array',
              description: 'Collected items, oldest first (at most 400).',
              maxLength: 400,
              items: {
                type: 'ref',
                ref: 'lex:app.protoimsg.town.collection#item',
              },
            },
            updatedAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
      item: {
        type: 'object',
        description: 'One collected item.',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            maxLength: 64,
            description:
              "The item's id in the app's catalog: '<pack>/<item>' (e.g. 'georgianRow/2-4-7').",
          },
          from: {
            type: 'string',
            maxLength: 64,
            description: "The shop it came from (e.g. 'oldTown.decor').",
          },
          addedAt: {
            type: 'string',
            format: 'datetime',
          },
        },
      },
    },
  },
  AppProtoimsgTownLayout: {
    lexicon: 1,
    id: 'app.protoimsg.town.layout',
    defs: {
      main: {
        type: 'record',
        description:
          "A space you've designed in proto town: what's placed where in your home or your neighborhood yard. Record key is the space: 'home' or 'yard'. Public, like every record: it holds item references and positions only.",
        key: 'any',
        record: {
          type: 'object',
          required: ['space', 'placements', 'updatedAt'],
          properties: {
            space: {
              type: 'string',
              description: 'Which space this layout furnishes. Matches the record key.',
              knownValues: ['home', 'yard'],
            },
            placements: {
              type: 'array',
              description:
                'Objects placed in the space: furniture (at most 200), walls and doors (at most 150) and painted floor tiles (at most 450).',
              maxLength: 800,
              items: {
                type: 'ref',
                ref: 'lex:app.protoimsg.town.layout#placement',
              },
            },
            style: {
              type: 'string',
              maxLength: 32,
              description:
                'How the space looks: the house in the yard, or the rooms inside the home. Unknown or missing values show the default.',
              knownValues: ['suburb', 'georgian', 'villa', 'cottage'],
            },
            updatedAt: {
              type: 'string',
              format: 'datetime',
            },
            version: {
              type: 'integer',
              minimum: 1,
              description:
                "Which version of the layout rules this record was saved under. 2: homes are open plan (a home saved before gets the new rooms' starter furniture once). 3: the front room is the living room (a bed there moves to the bedroom once). Missing means 1.",
            },
          },
        },
      },
      placement: {
        type: 'object',
        description:
          'One placed object. Set exactly one of `item` (an object you own) or `builtin` (a starter object every space has).',
        required: ['x', 'y'],
        properties: {
          item: {
            type: 'string',
            format: 'at-uri',
            description: "An equipment.rpg.item world object in the layout owner's own repo.",
          },
          builtin: {
            type: 'string',
            maxLength: 64,
            description:
              "A starter object id from the app's built-in catalog (e.g. 'couch', 'pine').",
            knownValues: [
              'bed',
              'nightstand',
              'couch',
              'armchair',
              'table',
              'bookshelf',
              'plant',
              'rug',
              'pine',
              'bush',
              'flowerbed',
              'bench',
              'lamppost',
              'pumpkins',
              'garden',
              'boulder',
              'stone',
              'chest',
              'barrel',
              'wildflowers',
              'wardrobe',
              'screen',
              'kitchenCounter',
              'stove',
              'fridge',
              'kitchenSink',
              'kitchenIsland',
              'diningTable',
              'diningChair',
              'bathtub',
              'toilet',
              'bathSink',
              'shower',
              'washer',
              'tallBookcase',
              'readingChair',
              'floorLamp',
              'fireplace',
              'bigPlant',
              'wall',
              'door',
              'floorOak',
              'floorParquet',
              'floorWalnut',
              'floorCherry',
              'floorBoards',
              'floorGrey',
              'floorChecker',
              'floorBath',
              'floorMosaic',
              'floorMarble',
              'floorStone',
            ],
          },
          x: {
            type: 'integer',
            minimum: 0,
            maximum: 63,
            description: "Tile column of the object's top-left footprint tile.",
          },
          y: {
            type: 'integer',
            minimum: 0,
            maximum: 63,
            description: "Tile row of the object's top-left footprint tile.",
          },
          rotation: {
            type: 'integer',
            minimum: 0,
            maximum: 3,
            default: 0,
            description: 'Facing: 0 down, 1 left, 2 right, 3 up (within what the object supports).',
          },
          display: {
            type: 'array',
            description:
              "Wardrobes only: the layout owner's rpg.actor items shown on this piece, in order.",
            maxLength: 7,
            items: {
              type: 'ref',
              ref: 'lex:app.protoimsg.town.layout#displayed',
            },
          },
        },
      },
      displayed: {
        type: 'object',
        description: 'One item shown on a wardrobe.',
        required: ['item'],
        properties: {
          item: {
            type: 'string',
            format: 'at-uri',
            description: "An equipment.rpg.item record in the layout owner's own repo.",
          },
          look: {
            type: 'string',
            description:
              "How it shows: 'icon' (its icon; the default) or 'worn' (the front-facing frame of how it looks on a character).",
            knownValues: ['icon', 'worn'],
            default: 'icon',
          },
        },
      },
    },
  },
} as const satisfies Record<string, LexiconDoc>;

export const schemas = Object.values(schemaDict);
export const lexicons: Lexicons = new Lexicons(schemas);
export const ids = {
  AppProtoimsgChatAllowlist: 'app.protoimsg.chat.allowlist',
  AppProtoimsgChatAuthVerify: 'app.protoimsg.chat.authVerify',
  AppProtoimsgChatBan: 'app.protoimsg.chat.ban',
  AppProtoimsgChatChannel: 'app.protoimsg.chat.channel',
  AppProtoimsgChatCommunity: 'app.protoimsg.chat.community',
  AppProtoimsgChatMessage: 'app.protoimsg.chat.message',
  AppProtoimsgChatPoll: 'app.protoimsg.chat.poll',
  AppProtoimsgChatRole: 'app.protoimsg.chat.role',
  AppProtoimsgChatRoom: 'app.protoimsg.chat.room',
  AppProtoimsgChatVote: 'app.protoimsg.chat.vote',
  AppProtoimsgTownCollection: 'app.protoimsg.town.collection',
  AppProtoimsgTownLayout: 'app.protoimsg.town.layout',
};
