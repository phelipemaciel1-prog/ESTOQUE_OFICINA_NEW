import type { ModuleManualSpec } from './pdfBuilder.ts';

export const MODULES_PART_3: ModuleManualSpec[] = [
  // =========================================================================
  // MÓDULO 07 — IMPORTAÇÃO LOG SMART, SCANNER/OCR, INVENTÁRIO E SAÍDAS
  // =========================================================================
  {
    code: '07',
    fileName: '07_Manual_Importacao_LogSmart_Inventario_Scanner_e_Saidas.pdf',
    shortName: 'Log Smart, Scanner, Inventário e Saídas',
    title: 'Importação Log Smart, Scanner/OCR, Inventário Físico e Saídas',
    subtitle:
      'Suite completa de movimentação e acuracidade: conciliação segura do Log Smart com campos protegidos, leitura por câmera/OCR, contagem cíclica de galpão e rastreabilidade do Histórico de Saídas.',
    category: 'Movimentação & Controle de Estoque',
    audience: 'Administradores, Supervisores e Operadores de Estoque',
    prerequisites: 'Permissões de Importação, Scanner, Inventário e Saídas',
    accentRgb: [15, 118, 110],
    overviewBullets: [
      'Importação e Conciliação Log Smart: leitura de planilhas, pré-visualização de alterações, proteção de campos travados e aprovação controlada.',
      'Scanner / Câmera integrada: leitura de Código de Barras, QR Code e OCR (reconhecimento de texto) de etiquetas metálicas de RG.',
      'Inventário Físico: abertura de rodada de contagem, bipagem rápida, apuração de sobras/faltas e aprovação gerencial.',
      'Histórico de Saídas: auditoria de saídas padrão, Saídas em Contingência, Outras Saídas e estorno/reentrada controlada.',
    ],
    sections: [
      {
        title: 'Importação e Conciliação do Log Smart (Sem Perder Dados Internos)',
        subtitle: 'Como sincronizar a base corporativa com o galpão físico com segurança total',
        blocks: [
          {
            type: 'paragraph',
            text: 'A conciliação com o Log Smart compara a planilha oficial exportada do portal corporativo com os registros atuais do Refrimaxx. O motor de importação foi projetado com travas de segurança para nunca sobrescrever silenciosamente informações operacionais valiosas cadastradas pela sua equipe.',
          },
          {
            type: 'workflow',
            title: 'Fluxo Seguro de Importação Log Smart',
            steps: [
              { step: 'PASSO 1', label: 'Upload Planilha', owner: '.xlsx / .csv' },
              { step: 'PASSO 2', label: 'Pré-Visualização', owner: 'Novos vs Diverg.' },
              { step: 'PASSO 3', label: 'Campos Travados', owner: 'Proteção Auto' },
              { step: 'PASSO 4', label: 'Revisão Humana', owner: 'Supervisor' },
              { step: 'PASSO 5', label: 'Confirmar Carga', owner: 'Log Registrado' },
            ],
          },
          {
            type: 'steps',
            title: 'Passo a Passo para Importar com Segurança',
            items: [
              {
                title: 'Baixe a planilha atualizada do Log Smart',
                detail:
                  'Salve o arquivo em formato .xlsx ou .csv sem renomear as colunas principais (RG, Série, Modelo, Status, Data).',
              },
              {
                title: 'Envie no módulo "Importar Log Smart"',
                detail:
                  'Arraste o arquivo para a área de upload. O sistema analisa todas as linhas e gera um relatório prévio sem alterar nada no banco ainda.',
              },
              {
                title: 'Analise Novos RGs, Alterações e Divergências',
                detail:
                  'Veja separadamente quantos RGs são novos, quantos já existem e quais possuem diferença de status ou modelo entre o Log Smart e o Refrimaxx.',
              },
              {
                title: 'Verifique os Campos Protegidos (Travados)',
                detail:
                  'Campos marcados pela operação interna (como observações de galpão, status de oficina, fotos, marcações de Retrabalho ou Observação) permanecem protegidos e não são apagados pela planilha.',
              },
              {
                title: 'Aprove e Conclua a Importação',
                detail:
                  'Após validar a prévia, clique em "Confirmar Importação". Um log completo da carga fica salvo para auditoria.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Regra de Ouro antes de Grandes Importações',
            text: 'Antes de executar uma carga massiva fora do padrão, verifique se o backup diário automático está em dia (Configurações > Backup). Nunca importe uma planilha com filtros ativos ou colunas embaralhadas.',
          },
        ],
      },
      {
        title: 'Scanner e Leitor OCR por Câmera (Celular ou Webcam)',
        subtitle: 'Identifique equipamentos sem digitar um único número',
        blocks: [
          {
            type: 'paragraph',
            text: 'O módulo Scanner transforma a câmera do celular (ou webcam/leitor USB no computador) em um coletor de dados profissional, reduzindo drasticamente erros de digitação em números longos de RG.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Modo Código de Barras & QR Code',
                text: 'Lê instantaneamente as etiquetas impressas pelo Refrimaxx ou etiquetas de fábrica Metalfrio/Ambev.',
              },
              {
                lead: 'Modo OCR (Reconhecimento de Texto)',
                text: 'Quando a etiqueta não tem código de barras (apenas a plaqueta metálica gravada), aponte a câmera bem focada para o número do RG para que o sistema extraia os dígitos automaticamente.',
              },
              {
                lead: 'Ações Rápidas após a Leitura',
                text: 'Assim que o RG é reconhecido, você pode em 1 clique: abrir a Ficha no Estoque, abrir/consultar a OS na Oficina, lançar no Inventário Físico ou registrar uma Movimentação.',
              },
            ],
          },
        ],
      },
      {
        title: 'Inventário Físico (Contagem Cíclica e Aprovação de Divergências)',
        subtitle: 'Elimine "equipamentos fantasma" e mantenha o galpão 100% batido',
        blocks: [
          {
            type: 'steps',
            title: 'Como Executar um Inventário Físico Completo',
            items: [
              {
                title: 'Inicie uma Nova Sessão de Inventário',
                detail:
                  'Defina o escopo (Galpão Completo, Setor específico ou Estoque Labasque) e dê um nome identificável (ex.: "Inventário Geral - Semana 12").',
              },
              {
                title: 'Bipe ou Digite os RGs Encontrados Fisicamente',
                detail:
                  'Caminhe pelas fileiras usando o Scanner no celular ou leitor sem fio. O sistema avisa na hora se o RG bipado já foi contado (evitando contagem dupla) ou se não constava no estoque sistêmico.',
              },
              {
                title: 'Analise o Painel de Divergências',
                detail:
                  'O relatório separa automaticamente em 3 listas: (1) Batidos (físico = sistema), (2) Faltantes (constam no sistema mas não foram encontrados no galpão) e (3) Sobras (encontrados no galpão mas fora do sistema ou marcados como saída).',
              },
              {
                title: 'Recontagem e Aprovação Gerencial',
                detail:
                  'Reconte apenas os itens divergentes. Somente perfis autorizados (Supervisor/Administrador) podem aprovar o fechamento do inventário e exportar o relatório assinado.',
              },
            ],
          },
        ],
      },
      {
        title: 'Histórico de Saídas e Rastreabilidade de Exceções',
        subtitle: 'Onde consultar tudo o que deixou o galpão — inclusive contingências',
        blocks: [
          {
            type: 'paragraph',
            text: 'Quando um equipamento deixa o estoque (por rota concluída, coleta Metalfrio, Saída em Contingência ou Outras Saídas), ele não é apagado: é transferido com histórico preservado para o módulo "Histórico de Saídas".',
          },
          {
            type: 'table',
            title: 'Tipos de Saída Auditados no Módulo',
            headers: ['Tipo de Saída', 'Origem Comum', 'Informações Obrigatórias'],
            colWidths: [40, 68, 70],
            rows: [
              ['Saída Padrão / Rota', 'Instalação (P) concluída em PDV ou expedição normal.', 'RG, Data, PDV/Destino, Rota e Responsável.'],
              ['Saída em Contingência', 'Liberação emergencial fora do fluxo padrão.', 'RG, Motivo detalhado, Autorizador e Destino.'],
              ['Outras Saídas', 'Transferência entre unidades, devolução técnica ou empréstimo.', 'RG, Justificativa, Destino e Documento/NF.'],
              ['Coleta / Baixa Sucata', 'Retirada em lote pela Metalfrio ou reciclagem autorizada.', 'RG, Manifesto/Romaneio, Placa e Motorista.'],
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Um equipamento que saiu em rota voltou no dia seguinte (recolha ou devolução). Devo apagar a saída?',
                cause: 'A saída anterior aconteceu de fato e precisa permanecer no histórico patrimonial.',
                solution:
                  'Não apague o histórico de saída! Registre o retorno/reentrada do equipamento pelo processo normal para manter a linha do tempo completa do RG.',
              },
              {
                problem: 'A câmera do Scanner não abre no celular.',
                cause: 'Permissão de câmera bloqueada no navegador ou acesso feito por endereço HTTP não seguro.',
                solution:
                  'Use o link HTTPS seguro (Acesso Remoto) e libere a permissão de Câmera nas configurações do site no Chrome/Safari.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 08 — GESTÃO FISCAL, NF DE RETORNO, SUCATAS E COLETA METALFRIO
  // =========================================================================
  {
    code: '08',
    fileName: '08_Manual_NF_Retorno_Sucatas_e_Coleta_Metalfrio.pdf',
    shortName: 'NF Retorno, Sucatas e Metalfrio',
    title: 'Gestão Fiscal: NF de Retorno, Sucatas e Coleta Metalfrio',
    subtitle:
      'Controle fiscal de armazenagem e retorno, importação em lote de XML/ZIP, vínculo fiscal em massa, fluxo de etapas de Sucatas/Retidos e emissão do Manifesto PDF com assinatura do motorista.',
    category: 'Gestão Fiscal & Logística Reversa',
    audience: 'Administradores, Supervisores, Equipe Fiscal e Logística Reversa',
    prerequisites: 'Permissões de NF Retorno / Armazenagem e Sucatas / Coleta Metalfrio',
    accentRgb: [190, 24, 93],
    overviewBullets: [
      'Controle de Notas Fiscais de Retorno e Armazenagem: entrada, saldo vinculado, pendências fiscais e vencimentos.',
      'Importação em Lote de arquivos XML e pacotes ZIP de NF-e, extraindo automaticamente chave, emitente, itens e RGs.',
      'Vínculo Fiscal em Massa: associe dezenas de equipamentos a uma NF de retorno em poucos cliques.',
      'Classificação e esteira de Sucatas & Retidos: acompanhamento por etapa até a liberação de coleta Metalfrio.',
      'Emissão de Romaneio / Manifesto Oficial em PDF com dados do motorista (Nome, CPF, Placa), assinatura e Relatório Diário de Coletas.',
    ],
    sections: [
      {
        title: 'Gestão de NF de Retorno e Armazenagem',
        subtitle: 'Mantendo o lastro fiscal de cada equipamento parado ou devolvido',
        blocks: [
          {
            type: 'paragraph',
            text: 'Equipamentos de terceiros armazenados no galpão exigem controle rigoroso de Notas Fiscais de remessa e retorno para evitar passivos fiscais e bloqueios de faturamento. O módulo NF Retorno / Armazenagem centraliza todas as notas e cruza automaticamente os itens fiscais com os RGs físicos do estoque.',
          },
          {
            type: 'steps',
            title: 'Importação de XML / ZIP e Vínculo Fiscal em Massa',
            items: [
              {
                title: 'Importe arquivos XML individuais ou um pacote ZIP completo',
                detail:
                  'Clique em "Importar XML / ZIP" e selecione dezenas de notas de uma só vez. O leitor fiscal extrai número da NF, série, data de emissão, chave de acesso (44 dígitos), CNPJ/emitente, CFOP, quantidades e observações complementares.',
              },
              {
                title: 'Confira a correspondência automática de RGs',
                detail:
                  'Quando os RGs constam nos dados adicionais ou descrição dos itens da NF-e, o sistema sugere o vínculo automático com o estoque.',
              },
              {
                title: 'Execute o Vínculo Fiscal em Massa quando necessário',
                detail:
                  'Para notas que chegam apenas com quantidade genérica por modelo, selecione a NF, escolha os RGs físicos correspondentes no galpão e clique em "Vincular em Massa".',
              },
              {
                title: 'Acompanhe Pendências Fiscais',
                detail:
                  'Use os filtros "Sem NF de Retorno", "Vínculo Parcial" e "Concluídas" para garantir que nenhum equipamento saia ou fique sem cobertura fiscal.',
              },
            ],
          },
        ],
      },
      {
        title: 'Fluxo de Sucatas, Retidos e Etapas de Coleta Metalfrio',
        subtitle: 'Controle de ponta a ponta da logística reversa até o embarque no caminhão',
        blocks: [
          {
            type: 'workflow',
            title: 'Esteira de Sucatas e Coleta Metalfrio',
            steps: [
              { step: 'ETAPA 1', label: 'Condenação / Retido', owner: 'Oficina/Estoque' },
              { step: 'ETAPA 2', label: 'Triagem Reversa', owner: 'Área de Sucata' },
              { step: 'ETAPA 3', label: 'Lote Metalfrio', owner: 'Vínculo Fiscal' },
              { step: 'ETAPA 4', label: 'Embarque Caminhão', owner: 'Conferência RG' },
              { step: 'ETAPA 5', label: 'Manifesto Assinado', owner: 'PDF + Baixa' },
            ],
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Classificação Clara (Sucata vs Retido)',
                text: 'Separa equipamentos definitivamente condenados (sucata) de equipamentos retidos aguardando laudo, autorização de descarte ou devolução à fábrica.',
              },
              {
                lead: 'Reaproveitamento Prévio de Peças',
                text: 'Antes da etapa de embarque da sucata, a oficina pode retirar componentes bons e registrá-los no Estoque de Peças com o RG de origem (Módulo 05).',
              },
              {
                lead: 'Formação do Lote de Coleta',
                text: 'Agrupe os RGs autorizados pela Metalfrio em uma coleta específica, conferindo quantidade, modelo e documentação fiscal antes do caminhão encostar na doca.',
              },
            ],
          },
        ],
      },
      {
        title: 'Romaneio / Manifesto PDF com Assinatura e Relatório Diário',
        subtitle: 'Comprovação jurídica e operacional de cada carga coletada',
        blocks: [
          {
            type: 'steps',
            title: 'Como Emitir o Manifesto Oficial de Coleta Metalfrio',
            items: [
              {
                title: 'Confira fisicamente todos os RGs carregados no caminhão',
                detail:
                  'Bipe ou marque cada RG que subiu na carroceria. Nunca deixe no manifesto um RG que ficou no pátio.',
              },
              {
                title: 'Preencha os Dados do Transportador / Motorista',
                detail:
                  'Informe obrigatoriamente Nome Completo do Motorista, CPF, Placa do Veículo, Transportadora, Data/Hora e número do Lote/NF.',
              },
              {
                title: 'Gere o Manifesto / Romaneio PDF',
                detail:
                  'O sistema gera o documento A4 oficial listando todos os RGs, modelos, totais, dados do motorista e campos de assinatura do conferente e do motorista.',
              },
              {
                title: 'Imprima, Colha a Assinatura e Arquive',
                detail:
                  'Imprima em 2 vias (1 para o motorista, 1 assinada arquivada pela Refrimaxx) e utilize o Relatório Diário de Coletas para prestação de contas gerencial.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Zero Caminhão Liberado sem Manifesto Conferido',
            text: 'A conferência RG a RG no carregamento e a assinatura com CPF/Placa no Manifesto PDF são a única garantia formal em caso de divergência na chegada da carga à fábrica Metalfrio.',
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Enviei um arquivo ZIP com 30 XMLs e alguns foram ignorados.',
                cause: 'Notas duplicadas já importadas anteriormente (proteção contra duplicidade por chave de 44 dígitos) ou arquivos que não são NF-e válidas (ex.: eventos de cancelamento).',
                solution:
                  'Confira o resumo exibido após o upload: ele indica exatamente quais chaves já existiam e quais arquivos não eram NF-e de produto.',
              },
              {
                problem: 'Um equipamento foi colocado por engano no lote de coleta antes de o caminhão sair.',
                cause: 'Seleção indevida durante a montagem do lote.',
                solution:
                  'Enquanto a coleta não for finalizada/baixada, remova o RG da lista do lote e regenere o Manifesto PDF atualizado antes da assinatura.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 09 — AUDITORIA DE CAMPO E CONTROLE DE DIÁRIAS E ADIANTAMENTOS
  // =========================================================================
  {
    code: '09',
    fileName: '09_Manual_Auditoria_Campo_e_Diarias.pdf',
    shortName: 'Auditoria de Campo e Diárias',
    title: 'Auditoria de Campo e Controle de Diárias & Adiantamentos',
    subtitle:
      'Dois módulos essenciais de campo e gestão: vistorias fotográficas padronizadas em PDVs (com formulário configurável e PDF/Excel) e controle financeiro transparente de diárias, carga/descarga e adiantamentos.',
    category: 'Operações de Campo & Administrativo',
    audience: 'Auditores de Campo, Supervisores, Administrativo/Financeiro e Administradores',
    prerequisites: 'Permissão de Auditoria de Campo e/ou Controle de Diárias',
    accentRgb: [217, 119, 6],
    overviewBullets: [
      'Auditoria de Campo: personalização completa do formulário (perguntas, rótulos, cor institucional e logotipo do cliente).',
      'Execução da visita no PDV pelo celular: coleta de dados do equipamento, respostas padronizadas e fotos categorizadas.',
      'Emissão de Relatório Profissional de Auditoria em PDF (com fotos organizadas) e planilha Excel para envio ao cliente.',
      'Diárias & Adiantamentos: cadastro de colaboradores/diaristas e lançamentos de Diária (+), Carga/Descarga (+) e Adiantamento (-).',
      'Fechamento de período (Abertos vs Acertados), cálculo automático do saldo líquido, anotações fixadas e exportação Excel.',
    ],
    sections: [
      {
        title: 'Auditoria de Campo — Configuração do Formulário Padrão',
        subtitle: 'Adapte o checklist de auditoria conforme a campanha ou exigência do cliente',
        blocks: [
          {
            type: 'paragraph',
            text: 'O módulo de Auditoria de Campo permite inspecionar equipamentos instalados em pontos de venda (PDVs) com padronização fotográfica e documental. Antes de ir a campo, o Supervisor/Administrador pode configurar a identidade e os quesitos avaliados.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Identidade Visual do Relatório',
                text: 'Configure o título da auditoria, logotipo exibido no cabeçalho e cor principal que aparecerá nos relatórios PDF entregues ao cliente.',
              },
              {
                lead: 'Perguntas e Rótulos Personalizáveis',
                text: 'Defina os critérios de conformidade (ex.: temperatura, limpeza, visibilidade, adesivagem, conservação de gaxeta, presença de concorrentes, RG conferido).',
              },
              {
                lead: 'Categorias de Fotos Obrigatórias',
                text: 'Estabeleça quais ângulos fotográficos cada auditor deve registrar na visita (Fachada do PDV, Equipamento de Frente, Interior, Etiqueta RG, Avaria/Não Conformidade).',
              },
            ],
          },
        ],
      },
      {
        title: 'Auditoria de Campo — Execução na Visita e Relatórios PDF/Excel',
        subtitle: 'Como registrar uma visita ao PDV em poucos minutos',
        blocks: [
          {
            type: 'steps',
            title: 'Passo a Passo do Auditor em Campo',
            items: [
              {
                title: 'Abra "Nova Auditoria" e identifique o PDV e o RG',
                detail:
                  'Informe data, nome/código do PDV, endereço/região e o RG/Modelo do equipamento auditado.',
              },
              {
                title: 'Responda o Checklist de Conformidade',
                detail:
                  'Marque cada pergunta configurada (Conforme / Não Conforme / N/A) e adicione observações objetivas sempre que encontrar irregularidade.',
              },
              {
                title: 'Capture as Fotos Categorizadas',
                detail:
                  'Tire as fotos diretamente pela câmera dentro de cada categoria para que o PDF final saia automaticamente legendado e organizado.',
              },
              {
                title: 'Salve e Exporte o Relatório Final (PDF ou Excel)',
                detail:
                  'Gere o PDF individual da auditoria para envio imediato ao cliente ou exporte o consolidado em Excel com todos os PDVs visitados no período.',
              },
            ],
          },
        ],
      },
      {
        title: 'Controle de Diárias, Carga/Descarga e Adiantamentos',
        subtitle: 'Transparência total no fechamento de pagamentos de colaboradores e diaristas',
        blocks: [
          {
            type: 'paragraph',
            text: 'O módulo de Diárias & Adiantamentos substitui caderninhos e anotações soltas, garantindo cálculo automático e sem erros entre valores a receber (+) e vales/adiantamentos (-), com histórico separado entre lançamentos "Abertos" e períodos já "Acertados".',
          },
          {
            type: 'table',
            title: 'Tipos de Lançamentos Financeiros no Módulo de Diárias',
            headers: ['Tipo de Lançamento', 'Sinal no Saldo', 'Uso Operacional'],
            colWidths: [42, 32, 104],
            rows: [
              ['Diária (+)', 'Soma (+)', 'Valor da diária trabalhada pelo colaborador/ajudante/motorista na data informada.'],
              ['Carga / Descarga (+)', 'Soma (+)', 'Adicional específico por operação de carga ou descarga de caminhão/carreta.'],
              ['Adiantamento (-)', 'Subtrai (-)', 'Vales, passagens, alimentação adiantada ou pagamentos parciais descontados no acerto.'],
            ],
          },
          {
            type: 'steps',
            title: 'Passo a Passo: Lançar e Fechar um Acerto de Período',
            items: [
              {
                title: 'Cadastre os Colaboradores',
                detail:
                  'Mantenha o cadastro de cada colaborador com nome, função, valor padrão de diária e chave PIX/dados bancários (opcional) para agilizar os lançamentos.',
              },
              {
                title: 'Registre os Lançamentos Diariamente',
                detail:
                  'Selecione o colaborador, data, tipo (Diária, Carga/Descarga ou Adiantamento), valor e uma descrição clara (ex.: "Descarga carreta Metalfrio").',
              },
              {
                title: 'Use Anotações Fixadas para Lembretes',
                detail:
                  'Precisa lembrar um combinado específico (ex.: "Descontar vale da semana passada no sábado")? Fixe uma anotação visível no painel do colaborador.',
              },
              {
                title: 'Execute o Fechamento / Acerto do Período',
                detail:
                  'Na data de pagamento, revise todos os itens na aba "Abertos", confira o Saldo Líquido (Créditos - Adiantamentos), clique em "Fechar / Marcar como Acertado" e exporte o recibo/planilha Excel para conferência.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Aba "Abertos" vs Aba "Acertados"',
            text: 'Os lançamentos fechados nunca são apagados: eles migram para a aba "Acertados" com a data do pagamento, permitindo consultar a qualquer momento quanto foi pago em qualquer quinzena ou mês anterior.',
          },
        ],
      },
      {
        title: 'Checklist de Controle e Solução de Problemas (FAQ)',
        subtitle: 'Conferência rápida de campo e financeiro',
        blocks: [
          {
            type: 'checklist',
            title: 'Boas Práticas dos Módulos de Campo e Diárias',
            items: [
              'Na Auditoria de Campo, sempre tirar foto nítida da etiqueta de RG antes de sair do PDV.',
              'Lançar diárias e vales no mesmo dia do ocorrido para evitar esquecimentos no fim da semana.',
              'Exportar o Excel de fechamento das Diárias antes de efetuar os pagamentos via PIX/transferência.',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'O valor líquido de um colaborador apareceu menor do que o esperado.',
                cause: 'Existe um lançamento do tipo "Adiantamento (-)" em aberto descontando do total bruto.',
                solution:
                  'Abra o extrato detalhado do colaborador na aba "Abertos" e confira linha a linha os créditos (+) e os adiantamentos (-) lançados.',
              },
              {
                problem: 'Preciso alterar as perguntas do formulário de Auditoria de Campo.',
                cause: 'Nova campanha ou cliente exigindo campos diferentes.',
                solution:
                  'Com perfil Administrador ou Supervisor, clique no botão "Configurar Formulário" dentro da Auditoria de Campo, ajuste os rótulos/perguntas e salve. Auditorias antigas preservam suas respostas originais.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 10 — RELATÓRIOS, CONFIGURAÇÕES, BACKUPS, ACESSO REMOTO E FAQ
  // =========================================================================
  {
    code: '10',
    fileName: '10_Manual_Relatorios_Configuracoes_Backup_e_Acesso_Remoto.pdf',
    shortName: 'Relatórios, Config., Backup e Remoto',
    title: 'Relatórios, Configurações, Backups, Acesso Remoto e FAQ',
    subtitle:
      'Manual do Administrador: Central de Relatórios PDF/Excel, Gestão de Usuários e Senhas, 9 Catálogos Personalizáveis, Política de Backups Anti-Perda de Dados, Acesso Remoto Seguro e Guia Geral de Solução de Problemas.',
    category: 'Administração, TI & Continuidade',
    audience: 'Administradores do Sistema, Gestores e Responsáveis de TI',
    prerequisites: 'Perfil ADMINISTRADOR (para configurações críticas, usuários e backups)',
    accentRgb: [71, 85, 105],
    overviewBullets: [
      'Central de Relatórios & PDF: consolidação gerencial de Estoque, Oficina, Peças, Rotas, Fiscal, Auditoria e Diárias.',
      'Gestão completa de Usuários: criação de contas, escolha de perfil, permissões granulares, ativação/bloqueio e redefinição de senhas.',
      'Catálogos Personalizáveis (9 listas mestres): mantenha padronizados modelos, fabricantes, locais, motivos, técnicos e categorias.',
      'Política de Backups Automáticos e Manuais (.json e SQLite) + protocolo oficial de atualização do sistema com ZERO perda de dados.',
      'Acesso Remoto Seguro (Túnel Cloudflare / Link HTTPS / QR Code para celular) e Guia Mestre de Resolução de Problemas (FAQ).',
    ],
    sections: [
      {
        title: 'Central de Relatórios e Indicadores Gerenciais',
        subtitle: 'Transformando dados operacionais em decisões rápidas para a diretoria',
        blocks: [
          {
            type: 'paragraph',
            text: 'A Central de Relatórios consolida informações de todos os módulos em documentos PDF prontos para apresentação e planilhas Excel para análises aprofundadas.',
          },
          {
            type: 'table',
            title: 'Principais Relatórios Disponíveis na Plataforma',
            headers: ['Relatório', 'Formatos', 'Decisão Gerencial que Apoia'],
            colWidths: [48, 28, 102],
            rows: [
              ['Posição Geral de Estoque (Ambev / Labasque)', 'PDF / Excel', 'Conferência patrimonial, disponibilidade por modelo e acuracidade.'],
              ['Produtividade e SLA da Oficina', 'PDF / Excel', 'Volume concluído por técnico, tempo médio de reparo, paradas e retrabalho.'],
              ['Consumo e Reposição de Peças', 'Excel', 'Curva de peças mais usadas, alertas de estoque mínimo e planejamento de compra.'],
              ['Desempenho de Rotas e CDDs', 'PDF / Excel / PNG', 'Taxa de entregas concluídas (P/R), PDVs fechados e eficiência por motorista.'],
              ['Pendências Fiscais e Coletas Metalfrio', 'PDF / Excel', 'Controle de NF de Retorno, manifestos assinados e relatório diário de coletas.'],
              ['Consolidado de Auditorias e Diárias', 'PDF / Excel', 'Qualidade em campo nos PDVs e fechamento financeiro de pagamentos.'],
            ],
          },
        ],
      },
      {
        title: 'Gestão de Usuários, Senhas e Catálogos Personalizáveis',
        subtitle: 'Mantendo o sistema limpo, padronizado e seguro',
        blocks: [
          {
            type: 'subhead',
            text: '1. Gestão de Usuários e Redefinição de Senhas',
          },
          {
            type: 'steps',
            title: 'Como Cadastrar ou Desativar um Colaborador',
            items: [
              {
                title: 'Criar Novo Usuário',
                detail:
                  'Acesse Configurações > Usuários > "Novo Usuário". Informe nome completo, login curto (sem acentos), senha inicial e selecione o perfil adequado (Administrador, Supervisor, Operador, Técnico, Auditor ou Consulta).',
              },
              {
                title: 'Ajustar Permissões Finas (opcional)',
                detail:
                  'Se o colaborador precisa de um módulo extra ou restrição específica, marque/desmarque as permissões individuais na caixa de edição do usuário.',
              },
              {
                title: 'Redefinir Senha Esquecida',
                detail:
                  'Localize o usuário na lista, clique em "Redefinir Senha", informe uma senha temporária segura e repasse exclusivamente ao titular.',
              },
              {
                title: 'Desligamento de Colaborador (Desative, Nunca Apague)',
                detail:
                  'Quando um funcionário sair da empresa, altere o status do usuário para INATIVO/BLOQUEADO imediatamente. Nunca apague o histórico de ações dele para não quebrar a auditoria.',
              },
            ],
          },
          {
            type: 'subhead',
            text: '2. Os 9 Catálogos Personalizáveis do Sistema',
          },
          {
            type: 'paragraph',
            text: 'Para evitar variações de digitação (como "Metalfrio", "METAL FRIO" e "M.Frio"), o sistema possui 9 catálogos centralizados em Configurações > Catálogos: Fabricantes, Modelos de Equipamentos, Categorias/Tipos, Localizações de Galpão, Motivos de Saída/Contingência, Motivos de Parada/Reprovação, Categorias de Peças, CDDs/Regiões e Equipes/Motoristas. Sempre cadastre novos termos no catálogo antes de liberar para uso diário.',
          },
        ],
      },
      {
        title: 'Backups Automáticos, Manuais e Atualização Sem Perda de Dados',
        subtitle: 'Blindagem total contra falhas de computador, queda de energia ou erro humano',
        blocks: [
          {
            type: 'paragraph',
            text: 'Os dados da Refrimaxx (estoque, fotos, OS, peças, rotas, notas fiscais e diárias) são o maior patrimônio digital da operação. O sistema conta com rotinas de proteção dupla: backups automáticos no servidor e exportação manual sob demanda.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Backup Automático Diário',
                text: 'O servidor realiza cópias de segurança periódicas do banco de dados SQLite, preservando pontos de restauração recentes sem depender de ação manual.',
              },
              {
                lead: 'Backup Manual (.json e Cópia Completa)',
                text: 'Em Configurações > Backups, o Administrador pode baixar um arquivo de backup completo a qualquer momento e guardar uma cópia externa (Google Drive, HD externo ou pendrive).',
              },
              {
                lead: 'Atualização do Sistema (Zero Perda de Dados)',
                text: 'As atualizações do Refrimaxx aplicam apenas migrações seguras (CREATE TABLE IF NOT EXISTS / ALTER TABLE ADD COLUMN) sobre o banco existente, sem nunca zerar tabelas. Mesmo assim, a boa prática obrigatória é baixar 1 backup manual antes de qualquer atualização de versão.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Regra 3-2-1 de Backup Corporativo',
            text: 'Mantenha sempre: (1) o banco ativo no computador servidor, (2) os backups automáticos locais e (3) pelo menos 1 cópia semanal baixada fora daquele computador (nuvem ou HD externo). Em caso de queima de HD ou furto do PC, sua empresa volta a operar em minutos.',
          },
        ],
      },
      {
        title: 'Acesso Remoto Seguro (Celulares e Acesso Externo)',
        subtitle: 'Conectando técnicos no celular e gestores fora da empresa com HTTPS',
        blocks: [
          {
            type: 'paragraph',
            text: 'Para que técnicos na oficina (via 4G/Wi-Fi), auditores em campo e gestores em casa acessem o servidor da empresa com segurança e suporte à câmera (que exige HTTPS), utilize a aba "Acesso Remoto" em Configurações.',
          },
          {
            type: 'table',
            title: 'Modos de Acesso ao Refrimaxx Gerenciador',
            headers: ['Cenário de Uso', 'Como Acessar', 'Vantagens'],
            colWidths: [40, 68, 70],
            rows: [
              [
                'Rede Interna (Escritório)',
                'Endereço IP local do servidor na rede Wi-Fi/cabo da empresa (ex.: http://192.168.x.x:3000).',
                'Velocidade máxima mesmo se a internet externa oscilar.',
              ],
              [
                'Túnel Rápido (QR Code)',
                'Ative o Túnel Seguro em Configurações > Acesso Remoto e escaneie o QR Code no celular.',
                'Não exige comprar domínio nem abrir portas no roteador; já fornece HTTPS para a câmera.',
              ],
              [
                'Domínio Próprio (Cloudflare)',
                'Opcional: vincular um domínio próprio ao Cloudflare Tunnel para ter endereço fixo permanente.',
                'Link permanente que não muda ao reiniciar o servidor (ideal para uso contínuo em campo).',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Não Tem Domínio Próprio?',
            text: 'Você NÃO precisa comprar domínio para usar no celular! O Túnel Rápido integrado gera automaticamente um link HTTPS seguro e um QR Code pronto para os técnicos escanearem. Só vale contratar um domínio próprio no futuro se quiser um endereço fixo personalizado (ex.: sistema.suaempresa.com.br).',
          },
        ],
      },
      {
        title: 'Checklist do Administrador e Guia Mestre de Resolução de Problemas',
        subtitle: 'Diagnóstico rápido para manter o Refrimaxx 100% disponível',
        blocks: [
          {
            type: 'checklist',
            title: 'Rotina Semanal de Governança (Administrador)',
            items: [
              'Baixar 1 cópia de backup manual e salvar em local externo (nuvem ou HD externo).',
              'Revisar a lista de Usuários Ativos e desativar imediatamente contas de colaboradores desligados.',
              'Conferir se há novos modelos/fabricantes fora do padrão e consolidar nos Catálogos.',
              'Verificar espaço livre em disco no computador servidor (principalmente devido ao volume de fotos).',
              'Testar o link/QR Code de Acesso Remoto caso o computador servidor tenha sido reiniciado.',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Ninguém na rede consegue abrir o sistema hoje de manhã.',
                cause: 'O computador servidor foi desligado/reiniciado ou o serviço do Refrimaxx não foi iniciado.',
                solution:
                  'Verifique se o PC servidor está ligado, conectado à rede e com o inicializador do Refrimaxx rodando. Se usar Túnel Rápido, reabra a tela de Acesso Remoto para gerar o novo link/QR.',
              },
              {
                problem: 'O celular do técnico abre o sistema, mas a câmera do Scanner não funciona.',
                cause: 'O celular está acessando por IP local HTTP sem cadeado (navegadores bloqueiam câmera em HTTP).',
                solution:
                  'Conecte o celular usando o link HTTPS do Acesso Remoto (ou QR Code seguro) e aceite a permissão de Câmera.',
              },
              {
                problem: 'Preciso restaurar um backup porque alguém fez uma importação errada.',
                cause: 'Erro operacional em carga em massa.',
                solution:
                  'Peça para todos pararem de lançar dados temporariamente, faça um backup preventivo do estado atual e utilize a opção de Restauração em Configurações > Backups escolhendo o ponto imediatamente anterior ao erro.',
              },
              {
                problem: 'O sistema parece lento para carregar fotos antigas.',
                cause: 'Múltiplas abas abertas, Wi-Fi congestionado ou disco do servidor próximo do limite.',
                solution:
                  'Feche abas duplicadas, verifique a qualidade do roteador Wi-Fi no galpão e confira o espaço livre em disco no servidor.',
              },
            ],
          },
        ],
      },
    ],
  },
];
