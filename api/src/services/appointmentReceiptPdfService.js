const PDFDocument = require('pdfkit');

const DEFAULT_MARGIN = 48;
const ROW_HEIGHT = 18;

const formatCurrency = (value) => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(value) || 0);
};

const cleanText = (value, fallback = '-') => {
  const text = String(value ?? '').trim();
  return text || fallback;
};

const addDivider = (doc) => {
  const y = doc.y;
  doc
    .moveTo(DEFAULT_MARGIN, y)
    .lineTo(doc.page.width - DEFAULT_MARGIN, y)
    .strokeColor('#D1D5DB')
    .lineWidth(1)
    .stroke();
  doc.moveDown(0.8);
  doc.strokeColor('#111827');
};

const buildAppointmentReceiptPdf = async (receipt) => {
  if (!receipt || typeof receipt !== 'object') {
    throw new TypeError('receipt is required');
  }

  return await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margin: DEFAULT_MARGIN,
      size: 'A4',
      info: {
        Title: receipt.title || 'Comprovante de Atendimento',
        Author: cleanText(receipt.business_name, 'Barbearia'),
        Subject: 'Comprovante de Atendimento',
      },
    });
    const chunks = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#111827')
      .text(cleanText(receipt.business_name, 'Barbearia'));

    const business = receipt.business || {};
    const businessLines = [
      business.phone ? `Telefone: ${business.phone}` : null,
      business.address ? `Endereço: ${business.address}` : null,
      business.email ? `E-mail: ${business.email}` : null,
    ].filter(Boolean);

    if (businessLines.length > 0) {
      doc.moveDown(0.2);
      for (const line of businessLines) {
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#4B5563')
          .text(line);
      }
    }
    doc.moveDown(0.8);
    addDivider(doc);

    // Title & Receipt Number
    doc
      .font('Helvetica-Bold')
      .fontSize(14)
      .fillColor('#111827')
      .text(receipt.title || 'COMPROVANTE DE ATENDIMENTO');
    
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#4B5563')
      .text(`Número: ${receipt.receipt_number || ''}`);
    doc.moveDown(0.8);

    // Customer & Professional Info
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#111827')
      .text('Detalhes do Atendimento');
    doc.moveDown(0.3);

    const detailLines = [
      `Cliente: ${cleanText(receipt.customer?.name, 'Cliente')}`,
      receipt.customer?.phone ? `Telefone do Cliente: ${receipt.customer.phone}` : null,
      `Profissional: ${cleanText(receipt.professional?.name, 'Profissional')}`,
      `Data: ${cleanText(receipt.appointment?.date)}`,
      `Hora: ${cleanText(receipt.appointment?.time)}`,
    ].filter(Boolean);

    for (const line of detailLines) {
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor('#374151')
        .text(line);
    }
    doc.moveDown(0.8);
    addDivider(doc);

    // Items Section
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#111827')
      .text('Itens do Atendimento');
    doc.moveDown(0.4);

    const tableWidth = doc.page.width - (DEFAULT_MARGIN * 2);
    const colWidths = {
      description: tableWidth * 0.5,
      qty: tableWidth * 0.15,
      price: tableWidth * 0.35,
    };

    // Table Header
    const headerY = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#111827')
      .text('Descrição', DEFAULT_MARGIN, headerY, { width: colWidths.description })
      .text('Qtd', DEFAULT_MARGIN + colWidths.description, headerY, { width: colWidths.qty, align: 'center' })
      .text('Valor', DEFAULT_MARGIN + colWidths.description + colWidths.qty, headerY, { width: colWidths.price, align: 'right' });

    doc.y = headerY + ROW_HEIGHT;

    const items = receipt.items || [];
    for (const item of items) {
      const rowY = doc.y;
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor('#374151')
        .text(cleanText(item.description), DEFAULT_MARGIN, rowY, { width: colWidths.description })
        .text(String(item.quantity || 1), DEFAULT_MARGIN + colWidths.description, rowY, { width: colWidths.qty, align: 'center' })
        .text(formatCurrency(item.gross_amount ?? (item.unit_price * item.quantity)), DEFAULT_MARGIN + colWidths.description + colWidths.qty, rowY, { width: colWidths.price, align: 'right' });
      doc.y = rowY + ROW_HEIGHT;
    }
    doc.moveDown(0.8);
    addDivider(doc);

    // Totals
    const totals = receipt.totals || {};
    const totalY = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#111827')
      .text('TOTAL BRUTO:', DEFAULT_MARGIN + tableWidth * 0.4, totalY, { width: tableWidth * 0.3 })
      .text(formatCurrency(totals.gross), DEFAULT_MARGIN + tableWidth * 0.7, totalY, { width: tableWidth * 0.3, align: 'right' });
    
    doc.y = totalY + ROW_HEIGHT;
    const discountY = doc.y;
    doc
      .text('DESCONTO:', DEFAULT_MARGIN + tableWidth * 0.4, discountY, { width: tableWidth * 0.3 })
      .text(formatCurrency(totals.discount), DEFAULT_MARGIN + tableWidth * 0.7, discountY, { width: tableWidth * 0.3, align: 'right' });

    doc.y = discountY + ROW_HEIGHT;
    const netY = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .text('TOTAL LÍQUIDO:', DEFAULT_MARGIN + tableWidth * 0.4, netY, { width: tableWidth * 0.3 })
      .text(formatCurrency(totals.net), DEFAULT_MARGIN + tableWidth * 0.7, netY, { width: tableWidth * 0.3, align: 'right' });

    doc.moveDown(1.5);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .fillColor('#9CA3AF')
      .text('Este documento não é um documento fiscal.', DEFAULT_MARGIN, doc.y, { align: 'center' });

    doc.end();
  });
};

module.exports = {
  buildAppointmentReceiptPdf,
};
