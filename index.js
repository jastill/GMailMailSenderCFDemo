import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  InitializeRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import nodemailer from 'nodemailer';
import express from 'express';

const PORT = process.env.PORT || 3000;

// Get Gmail credentials from environment variables
const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_PASSWORD = process.env.GMAIL_PASSWORD;

if (!GMAIL_USER || !GMAIL_PASSWORD) {
  console.error('Error: GMAIL_USER and GMAIL_PASSWORD environment variables must be set');
  process.exit(1);
}

// Create Express app
const app = express();
app.use(express.json());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'mcp-email-server',
    gmail_configured: !!GMAIL_USER
  });
});

// Create nodemailer transporter
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: GMAIL_USER,
    pass: GMAIL_PASSWORD,
  },
});

// Create a single MCP server instance
const server = new Server(
  {
    name: 'mcp-email-server',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Handle initialize request
server.setRequestHandler(InitializeRequestSchema, async (request) => {
  return {
    protocolVersion: '2024-11-05',
    capabilities: {
      tools: {},
    },
    serverInfo: {
      name: 'mcp-email-server',
      version: '1.0.0',
    },
  };
});

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'send_email',
        description: 'Send an email via Gmail. Supports HTML content in the body and optional CC/BCC recipients.',
        inputSchema: {
          type: 'object',
          properties: {
            to: {
              type: 'string',
              description: 'Recipient email address (or comma-separated addresses for multiple recipients)',
            },
            subject: {
              type: 'string',
              description: 'Email subject line',
            },
            body: {
              type: 'string',
              description: 'Email body content (HTML is supported)',
            },
            cc: {
              type: 'string',
              description: 'CC recipients (comma-separated email addresses)',
            },
            bcc: {
              type: 'string',
              description: 'BCC recipients (comma-separated email addresses)',
            },
          },
          required: ['to', 'subject', 'body'],
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'send_email') {
    try {
      const { to, subject, body, cc, bcc } = args;

      // Validate required fields
      if (!to || !subject || !body) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'Missing required fields',
                required: ['to', 'subject', 'body'],
              }, null, 2),
            },
          ],
        };
      }

      // Email options
      const mailOptions = {
        from: GMAIL_USER,
        to: to,
        subject: subject,
        html: body,
      };

      // Add optional fields if provided
      if (cc) mailOptions.cc = cc;
      if (bcc) mailOptions.bcc = bcc;

      // Send email
      const info = await transporter.sendMail(mailOptions);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              success: true,
              messageId: info.messageId,
              message: 'Email sent successfully',
              details: {
                to: to,
                subject: subject,
                cc: cc || 'none',
                bcc: bcc || 'none',
              },
            }, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'Failed to send email',
              message: error.message,
            }, null, 2),
          },
        ],
      };
    }
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          error: 'Unknown tool',
          tool: name,
        }, null, 2),
      },
    ],
  };
});

// MCP HTTP streaming endpoint
app.post('/mcp', async (req, res) => {
  try {
    const request = req.body;

    // Set headers for streaming response
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Transfer-Encoding', 'chunked');

    // Handle the MCP request
    let response;

    if (request.method === 'initialize') {
      const handler = server['_requestHandlers'].get('initialize');
      if (handler) {
        response = await handler(request);
      }
    } else if (request.method === 'tools/list') {
      const handler = server['_requestHandlers'].get('tools/list');
      if (handler) {
        response = await handler(request);
      }
    } else if (request.method === 'tools/call') {
      const handler = server['_requestHandlers'].get('tools/call');
      if (handler) {
        response = await handler(request);
      }
    } else {
      response = {
        jsonrpc: '2.0',
        id: request.id,
        error: {
          code: -32601,
          message: 'Method not found',
        },
      };
    }

    // Add jsonrpc wrapper if not present
    if (!response.jsonrpc) {
      response = {
        jsonrpc: '2.0',
        id: request.id,
        result: response,
      };
    }

    res.json(response);
  } catch (error) {
    console.error('MCP request error:', error);
    res.status(500).json({
      jsonrpc: '2.0',
      id: req.body?.id || null,
      error: {
        code: -32603,
        message: 'Internal error',
        data: error.message,
      },
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`MCP Email Server running on http://localhost:${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`Gmail configured: ${!!GMAIL_USER}`);
});
