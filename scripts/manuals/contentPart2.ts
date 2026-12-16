import type { ModuleManualSpec } from './pdfBuilder.ts';

export const MODULES_PART_2: ModuleManualSpec[] = [
  // =========================================================================
  // MÓDULO 04 — PAINEL DO TÉCNICO NO CELULAR (EXECUÇÃO EM BANCADA)
  // =========================================================================
  {
    code: '04',
    fileName: '04_Manual_Painel_do_Tecnico_Celular.pdf',
    shortName: 'Painel do Técnico (Celular)',
    title: 'Guia Prático do Técnico de Oficina (Uso no Celular)',
    subtitle:
      'Manual passo a passo pensado para o dia a dia na bancada: 3 filas simples, Leitor de QR/RG, botão 1-toque Iniciar Bancada, Barra de Prontidão, 7 fotos padronizadas, pedido de peças e recados.',
    category: 'Execução Técnica em Bancada',
    audience: 'Técnicos de Refrigeração / Oficina Mecânica e Encarregados de Bancada',
    prerequisites: 'Usuário com perfil TECNICO (ou permissão de oficina) e celular com câmera e acesso à rede/internet',
    accentRgb: [5, 150, 105],
    overviewBullets: [
      'Visão simplificada com 3 filas principais ("Fazer Agora", "Em Andamento", "Paradas/Env.") e filtros extras recolhíveis.',
      'Aviso Verde de Peça Separada: saiba na hora quando o almoxarifado liberou sua peça e destravou a OS.',
      'Localização instantânea pelo Leitor de QR Code / RG na câmera do celular e botão de 1 toque "Iniciar Bancada".',
      'Barra de Prontidão (5 itens obrigatórios), preenchimento correto do Parecer Técnico e padrão das 7 fotos da OS.',
      'Como pedir peças sem sair da bancada, trocar Recados com o escritório, registrar Parada Justificada e usar "Terminei" / "Desfazer Terminei".',
    ],
    sections: [
      {
        title: 'Conhecendo sua Tela no Celular (As 3 Filas Principais)',
        subtitle: 'Tudo o que você precisa para trabalhar na bancada sem confusão',
        blocks: [
          {
            type: 'paragraph',
            text: 'O Painel do Técnico foi feito especificamente para ser usado com uma mão no celular ao lado do equipamento. Em vez de menus complicados de escritório, você trabalha com apenas 3 filas claras no topo da tela. Filtros secundários (por modelo, busca ou período) ficam recolhidos no botão de filtro para não poluir a tela.',
          },
          {
            type: 'table',
            title: 'Entendendo as 3 Filas do Técnico',
            headers: ['Fila no Celular', 'O que Fica Aqui', 'O que Você Deve Fazer'],
            colWidths: [38, 70, 70],
            rows: [
              [
                '1. Fazer Agora',
                'OS novas atribuídas a você, OS devolvidas pelo escritório (com alerta) e OS cuja peça acabou de ser liberada.',
                'Escolha o próximo equipamento (ou leia o QR Code) e toque em "Iniciar Bancada".',
              ],
              [
                '2. Em Andamento',
                'Equipamentos que você já puxou para a bancada e está diagnosticando, testando ou consertando.',
                'Preencha o Parecer Técnico, tire as fotos obrigatórias, peça peças se precisar e toque em "Terminei".',
              ],
              [
                '3. Paradas / Env.',
                'OS pausadas aguardando peça/escritório/Metalfrio e OS já enviadas para conferência do escritório.',
                'Acompanhe o retorno. Se a peça chegar, o sistema avisa em verde e libera a retomada.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Banner Verde "Peça Separada / Liberada"',
            text: 'Sempre que o almoxarifado atende um pedido de peça seu, o cartão daquela OS recebe um banner verde em destaque avisando que a peça já está separada e a OS foi destravada automaticamente. Você não precisa ficar perguntando no balcão toda hora!',
          },
        ],
      },
      {
        title: 'Fluxo Completo de Atendimento de uma OS na Bancada',
        subtitle: 'Do momento em que o equipamento chega até o envio para conferência',
        blocks: [
          {
            type: 'workflow',
            title: 'Passo a Passo do Técnico na Bancada',
            steps: [
              { step: '1. ACHAR', label: 'Ler QR ou Abrir Fila', owner: 'Celular' },
              { step: '2. PUXAR', label: 'Iniciar Bancada', owner: '1 Toque' },
              { step: '3. FAZER', label: 'Parecer + Peças', owner: 'Diagnóstico' },
              { step: '4. FOTOS', label: 'Barra Prontidão 5/5', owner: 'Câmera' },
              { step: '5. ENVIAR', label: 'Terminei', owner: 'Vai p/ Escritório' },
            ],
          },
          {
            type: 'steps',
            title: 'Roteiro Prático na Bancada',
            items: [
              {
                title: 'Localize a OS pelo Leitor de QR/RG ou pela lista',
                detail:
                  'Toque no ícone de Câmera/QR no topo do painel e aponte para a etiqueta do equipamento para abrir a OS exata em 1 segundo, evitando trabalhar no RG errado.',
              },
              {
                title: 'Toque no botão "Iniciar Bancada" (1 toque)',
                detail:
                  'Ao puxar o equipamento para sua bancada, toque em "Iniciar Bancada". Isso move a OS para "Em Andamento" e avisa automaticamente ao escritório (no Kanban) que você começou o serviço.',
              },
              {
                title: 'Faça o Diagnóstico e Preencha o Parecer Técnico',
                detail:
                  'Escreva de forma clara o defeito encontrado e o serviço executado. Se o equipamento ainda está em teste (ex.: carga de gás/24h), você pode salvar com o texto "EM ANÁLISE" — mas o sistema bloqueia o envio se o parecer estiver totalmente vazio.',
              },
              {
                title: 'Complete a Barra de Prontidão (5 itens) e as Fotos',
                detail:
                  'Acompanhe a barra verde no topo da OS: ela mostra exatamente o que ainda falta antes de clicar em "Terminei". Tire as fotos diretamente pela câmera do celular com boa iluminação.',
              },
              {
                title: 'Toque em "Terminei" (e saiba usar "Desfazer Terminei")',
                detail:
                  'Com tudo pronto, toque em "Terminei" para enviar à Conferência Rápida do escritório. Esqueceu uma foto ou detalhe logo depois? Toque em "Desfazer Terminei" para puxar a OS de volta antes que o escritório aprove.',
              },
            ],
          },
        ],
      },
      {
        title: 'Barra de Prontidão e Padrão Oficial das 7 Fotos da OS',
        subtitle: 'Como tirar fotos que passam de primeira na Conferência Rápida do escritório',
        blocks: [
          {
            type: 'paragraph',
            text: 'A Barra de Prontidão acompanha 5 marcos essenciais da OS: Parecer Técnico preenchido + 4 fotos obrigatórias principais (Checklist, Equipamento, RG e Equipamento Pronto). Além das 4 obrigatórias, existem 3 espaços extras (Outros 1, 2 e 3) para registrar detalhes de defeitos, peças trocadas ou avarias graves.',
          },
          {
            type: 'table',
            title: 'Guia dos 7 Slots Fotográficos do Painel do Técnico',
            headers: ['Slot da Foto', 'Obrigatoriedade', 'O que Deve Aparecer com Nitidez'],
            colWidths: [40, 34, 104],
            rows: [
              [
                '1. CHECKLIST',
                'Obrigatória (Prontidão)',
                'Foto frontal e legível da ficha de checklist preenchida/assinada (quando aplicável ao padrão Ambev).',
              ],
              [
                '2. EQUIP (Chegada)',
                'Obrigatória (Prontidão)',
                'Equipamento inteiro de frente, mostrando estado geral, porta, adesivagem e gabinete na chegada.',
              ],
              [
                '3. RG (Etiqueta)',
                'Obrigatória (Prontidão)',
                'Close bem focado da etiqueta metálica/adesiva do RG e número de série, 100% legível sem reflexo.',
              ],
              [
                '4. EQUIP_PRONTO',
                'Obrigatória (Prontidão)',
                'Equipamento limpo, montado, funcionando e com acabamento final concluído após o reparo.',
              ],
              [
                '5. OUTROS 1',
                'Complementar',
                'Detalhe de defeito interno (ex.: vazamento na serpentina, compressor queimado, chicote danificado).',
              ],
              [
                '6. OUTROS 2',
                'Complementar',
                'Registro de peça nova instalada ou avaria estrutural que justifica orçamento Metalfrio/condenação.',
              ],
              [
                '7. OUTROS 3',
                'Complementar',
                'Foto extra de termômetro/temperatura atingida, teste elétrico ou etiqueta secundária.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Regra de Qualidade Fotográfica',
            text: 'Fotos tremidas, escuras ou com o RG cortado são o principal motivo de devolução na Conferência Rápida. Limpe a lente do celular antes do turno e confira a nitidez da foto do RG por 2 segundos antes de salvar.',
          },
        ],
      },
      {
        title: 'Pedido de Peças, Parada Justificada e Recados com o Escritório',
        subtitle: 'Resolva pendências sem abandonar sua bancada',
        blocks: [
          {
            type: 'subhead',
            text: '1. Como Solicitar Peças pelo Celular',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Abra a aba/botão "Pedir Peça" dentro da OS',
                text: 'Pesquise a peça pelo nome ou código no almoxarifado, informe a quantidade necessária e adicione uma observação curta se precisar (ex.: "110V" ou "modelo VNF").',
              },
              {
                lead: 'Vínculo Automático com a OS',
                text: 'O pedido cai na hora na tela do Almoxarifado/Escritório já vinculado ao RG e ao seu nome.',
              },
              {
                lead: 'Retomada Automática',
                text: 'Assim que o almoxarifado separa e marca como ATENDIDO, você recebe o aviso verde na OS e pode retirar a peça e concluir o serviço.',
              },
            ],
          },
          {
            type: 'subhead',
            text: '2. Quando e Como Usar a "Parada Justificada"',
          },
          {
            type: 'paragraph',
            text: 'Se você não consegue terminar o equipamento agora por um motivo externo, nunca deixe a OS parada em silêncio em "Em Andamento". Toque em "Pausar / Parada" e selecione o motivo exato para que o SLA e o escritório saibam o que destravar:',
          },
          {
            type: 'table',
            title: 'Motivos Oficiais de Parada Justificada',
            headers: ['Motivo', 'Quando Selecionar', 'Quem Precisa Agir'],
            colWidths: [34, 88, 56],
            rows: [
              ['PECA', 'Falta peça no estoque ou aguardando separação no almoxarifado.', 'Almoxarifado / Compras'],
              ['METALFRIO', 'Aguardando aprovação de orçamento, laudo ou retorno da fábrica/Metalfrio.', 'Escritório da Oficina'],
              ['TECNICO', 'Aguardando segunda opinião técnica, teste prolongado ou ferramenta específica.', 'Encarregado / Técnico'],
              ['OUTRO', 'Qualquer outra trava operacional (ex.: dúvida de RG, aguardando definição cliente).', 'Escritório (obrigatório detalhar)'],
            ],
          },
          {
            type: 'subhead',
            text: '3. Recados da OS (Fale Direto com o Escritório)',
          },
          {
            type: 'paragraph',
            text: 'Use o campo "Recados" dentro da própria OS para avisar dúvidas como "RG na plaqueta está diferente do cadastro" ou "Gabinete podre, avaliar sucata". O escritório vê um alerta imediato na barra superior e responde no mesmo histórico — nada se perde em conversas soltas de WhatsApp.',
          },
        ],
      },
      {
        title: 'Checklist do Técnico e Solução de Problemas (FAQ)',
        subtitle: 'Guia rápido para evitar devoluções e travamentos no celular',
        blocks: [
          {
            type: 'checklist',
            title: 'Antes de Clicar em "Terminei", Confira 5 Pontos',
            items: [
              'O RG da etiqueta física bate exatamente com o RG da OS aberta no celular?',
              'O Parecer Técnico descreve claramente o defeito encontrado e o que foi trocado/reparado?',
              'A Barra de Prontidão está completa (Checklist, Equipamento, RG legível e Equipamento Pronto)?',
              'Todas as peças usadas foram solicitadas/registradas para manter o almoxarifado correto?',
              'Se houver alguma observação importante para o escritório, ela foi escrita nos Recados da OS?',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'O botão "Terminei" não deixa enviar a OS.',
                cause: 'O Parecer Técnico está em branco ou falta item obrigatório exigido pela regra de prontidão.',
                solution:
                  'Olhe a Barra de Prontidão no topo da OS: ela mostra em vermelho o que faltou. Preencha o parecer (ou escreva "EM ANÁLISE" se aplicável) e anexe as fotos pendentes.',
              },
              {
                problem: 'A foto demora para subir ou dá erro de conexão.',
                cause: 'Sinal fraco de Wi-Fi no fundo do galpão ou queda momentânea do 4G.',
                solution:
                  'Aproxime-se de uma área com melhor sinal e tente enviar novamente. O sistema reduz o peso da imagem automaticamente para economizar dados.',
              },
              {
                problem: 'Cliquei em "Terminei" sem querer antes de colocar a foto final.',
                cause: 'Toque acidental antes de revisar todos os slots.',
                solution:
                  'Vá na fila "Paradas / Env.", abra a OS e toque em "Desfazer Terminei" para trazê-la de volta à sua bancada.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 05 — ALMOXARIFADO E ESTOQUE DE PEÇAS DA OFICINA
  // =========================================================================
  {
    code: '05',
    fileName: '05_Manual_Estoque_de_Pecas_Oficina.pdf',
    shortName: 'Estoque de Peças da Oficina',
    title: 'Almoxarifado e Estoque de Peças da Oficina',
    subtitle:
      'Controle rigoroso de peças novas e retiradas (sucata/RG origem), endereçamento físico Estante-Prateleira-Caixa, atendimento de pedidos dos técnicos, destravamento automático de OS e contagem de prateleira.',
    category: 'Almoxarifado & Suprimentos',
    audience: 'Almoxarifes, Operadores de Oficina, Supervisores e Administradores',
    prerequisites: 'Permissão de acesso ao módulo Estoque de Peças',
    accentRgb: [180, 83, 9],
    overviewBullets: [
      'Cadastro completo de peças com código interno/fabricante, estoque mínimo, categoria, compatibilidade e preço/custo.',
      'Endereçamento físico padronizado (Estante - Prateleira - Caixa, ex.: E01-P02-C03) para achar qualquer peça em segundos.',
      'Separação entre Peças Novas e Peças Retiradas (reaproveitadas com RG de Origem) + gestão da aba "A Identificar".',
      'Fila de Pedidos de Peças dos Técnicos: separar, aprovar/atender e destravar automaticamente OS paradas por peça.',
      'Contagem de Prateleira (Inventário Rotativo), Histórico completo de Movimentações (Entrada/Saída/Ajuste), Etiquetas QR e Exportação Excel.',
    ],
    sections: [
      {
        title: 'Organização Física e Endereçamento de Prateleiras',
        subtitle: 'Padrão de localização para eliminar perdas de tempo procurando peças',
        blocks: [
          {
            type: 'paragraph',
            text: 'Um almoxarifado de refrigeração eficiente depende de duas regras: saldo confiável no sistema e endereço físico padronizado nas estantes. O módulo de Estoque de Peças adota o código tridimensional Estante-Prateleira-Caixa para localizar desde um termostato até um compressor.',
          },
          {
            type: 'table',
            title: 'Padrão Oficial de Endereçamento Físico',
            headers: ['Segmento', 'Exemplo', 'Significado Prático'],
            colWidths: [34, 34, 110],
            rows: [
              ['Estante (E)', 'E01, E02, E03...', 'Identifica a estante física ou corredor dentro do almoxarifado.'],
              ['Prateleira (P)', 'P01, P02, P03...', 'Nível vertical da estante (geralmente P01 de baixo para cima ou topo conforme etiqueta).'],
              ['Caixa / Gaveta (C)', 'C01, C02, C03...', 'Caixa bin ou divisória exata onde a peça está guardada.'],
              ['Endereço Completo', 'E01-P02-C03', 'Estante 01, Prateleira 02, Caixa 03 — impresso na etiqueta QR da caixa.'],
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Alertas de Estoque Mínimo e Zerado',
            text: 'Configure o campo "Estoque Mínimo" em todas as peças de alto giro (micromotores, termostatos, gaxetas, relés, filtros secadores, gás). O sistema destaca automaticamente em amarelo os itens abaixo do mínimo e em vermelho os itens zerados, formando sua lista pronta de compras.',
          },
        ],
      },
      {
        title: 'Peças Novas, Peças Retiradas (RG Origem) e Aba "A Identificar"',
        subtitle: 'Rastreabilidade total do reaproveitamento de componentes bons',
        blocks: [
          {
            type: 'paragraph',
            text: 'Na operação de oficina, muitas peças em perfeito estado são retiradas de equipamentos condenados (sucatas) antes da coleta Metalfrio. O Refrimaxx separa claramente o estoque de peças novas compradas das peças retiradas, preservando o RG de origem.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Peças Novas',
                text: 'Entram por compra/reposição com saldo em estoque principal, vinculadas a fornecedor, nota ou pedido de reposição.',
              },
              {
                lead: 'Peças Retiradas (RG Origem)',
                text: 'Ao cadastrar uma peça reaproveitada, informe a origem "Retirada" e o RG do equipamento de onde ela saiu. Isso cria rastreabilidade completa de qualidade e custo.',
              },
              {
                lead: 'Aba "A Identificar"',
                text: 'Quando um técnico retira uma peça boa na correria da bancada sem saber o código exato, ela pode ser lançada rapidamente em "A Identificar". O almoxarife depois confere o modelo, define o endereço físico e efetiva no estoque organizado.',
              },
              {
                lead: 'Etiquetas QR de Caixa/Peça',
                text: 'Imprima etiquetas QR diretamente da lista de peças para colar nas caixas organizadoras e facilitar a contagem rápida com celular.',
              },
            ],
          },
        ],
      },
      {
        title: 'Atendimento de Pedidos dos Técnicos e Destravamento Automático',
        subtitle: 'Como o almoxarifado mantém a oficina rodando sem paradas desnecessárias',
        blocks: [
          {
            type: 'workflow',
            title: 'Fluxo de Pedido de Peça Integrado à Oficina',
            steps: [
              { step: 'ETAPA 1', label: 'Técnico Pede Peça', owner: 'Celular na OS' },
              { step: 'ETAPA 2', label: 'Alerta no Escritório', owner: 'Barra Superior' },
              { step: 'ETAPA 3', label: 'Separação Física', owner: 'Almoxarife' },
              { step: 'ETAPA 4', label: 'Marcar ATENDIDO', owner: 'Baixa Saldo Auto' },
              { step: 'ETAPA 5', label: 'OS Destravada', owner: 'Aviso Verde Téc.' },
            ],
          },
          {
            type: 'steps',
            title: 'Passo a Passo para Atender um Pedido de Peça',
            items: [
              {
                title: 'Acesse a aba "Pedidos de Peças"',
                detail:
                  'Veja todos os pedidos pendentes ordenados por urgência, com nome do técnico, RG da OS, peça solicitada, quantidade e endereço físico da prateleira.',
              },
              {
                title: 'Separe a peça no endereço indicado',
                detail:
                  'Vá diretamente à estante/prateleira/caixa mostrada na linha (ex.: E02-P01-C05) e confirme a quantidade e voltagem solicitadas.',
              },
              {
                title: 'Clique em "Atender / Entregar"',
                detail:
                  'O sistema faz 3 ações simultâneas automaticamente: (1) dá baixa exata na quantidade do estoque, (2) grava a movimentação vinculada ao RG/OS e (3) se a OS estava pausada por "Aguardando Peça", destrava a OS e acende o aviso verde "Peça Separada" no celular do técnico.',
              },
              {
                title: 'Caso não haja saldo em estoque',
                detail:
                  'Use o status apropriado ou envie um recado na OS informando o prazo de compra para que o técnico e a supervisão não fiquem no escuro.',
              },
            ],
          },
        ],
      },
      {
        title: 'Movimentações, Contagem de Prateleira (Inventário) e Exportação',
        subtitle: 'Garantindo que o saldo do sistema bata 100% com a prateleira física',
        blocks: [
          {
            type: 'subhead',
            text: '1. Registro de Entradas, Saídas e Ajustes',
          },
          {
            type: 'paragraph',
            text: 'Toda alteração de saldo gera uma linha imutável no Histórico de Movimentações com tipo (ENTRADA, SAIDA ou AJUSTE), quantidade anterior, quantidade nova, responsável, data/hora e justificativa/OS vinculada.',
          },
          {
            type: 'subhead',
            text: '2. Contagem de Prateleira (Inventário Rotativo)',
          },
          {
            type: 'steps',
            title: 'Como Fazer Contagem Cíclica sem Parar a Oficina',
            items: [
              {
                title: 'Escolha uma estante por dia (ex.: E01 na segunda, E02 na terça)',
                detail:
                  'Abra a aba "Contagem de Prateleira" e filtre pela estante que será conferida.',
              },
              {
                title: 'Informe a quantidade física contada',
                detail:
                  'O sistema compara automaticamente a contagem física com o saldo sistêmico e destaca divergências (sobras ou faltas).',
              },
              {
                title: 'Aplique o ajuste justificado',
                detail:
                  'Após recontar itens com diferença, confirme o ajuste para sincronizar o saldo com registro de auditoria.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Nenhuma Peça Sai Sem Baixa',
            text: 'Retirar uma peça da caixa "só para testar" sem lançar no sistema destrói a acuracidade do estoque e causa falta surpresa na oficina. Toda saída deve passar por Pedido do Técnico ou Saída Avulsa vinculada à OS.',
          },
        ],
      },
      {
        title: 'Checklist do Almoxarifado e Solução de Problemas (FAQ)',
        subtitle: 'Rotina de excelência para o controle de peças',
        blocks: [
          {
            type: 'checklist',
            title: 'Checklist Semanal do Almoxarifado',
            items: [
              'Conferir todos os pedidos pendentes dos técnicos ao iniciar e no meio de cada turno.',
              'Classificar e endereçar todas as peças acumuladas na aba "A Identificar".',
              'Exportar a lista de peças abaixo do "Estoque Mínimo" / Zeradas e enviar para reposição.',
              'Realizar contagem de prateleira em pelo menos 1 estante ou nos 20 itens de maior giro.',
              'Verificar se todas as caixas físicas possuem etiqueta QR legível e atualizada.',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Atendi o pedido de peça, mas a OS do técnico continuou parada.',
                cause: 'A OS podia estar pausada por outro motivo (ex.: METALFRIO ou OUTRO) ou ainda havia um segundo pedido de peça pendente para a mesma OS.',
                solution:
                  'Verifique se todos os pedidos daquele RG foram marcados como ATENDIDO. O destravamento automático ocorre quando a parada é por peça e o atendimento é concluído.',
              },
              {
                problem: 'O saldo no sistema mostra 3 unidades, mas a caixa está vazia.',
                cause: 'Peças retiradas diretamente da prateleira sem registro de saída ou erro em entrada anterior.',
                solution:
                  'Confira o Histórico de Movimentações da peça para rastrear a última saída e regularize via Contagem de Prateleira com justificativa.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 06 — GESTÃO DE ROTAS, LOGÍSTICA E CADASTRO DE PDVs
  // =========================================================================
  {
    code: '06',
    fileName: '06_Manual_Rotas_Logistica_e_PDVs.pdf',
    shortName: 'Rotas, Logística e PDVs',
    title: 'Gestão de Rotas, Logística e Cadastro de PDVs',
    subtitle:
      'Planejamento e execução de rotas AMBEV e LABASQUE nos CDDs Brasília e Gama: Instalações (P), Recolhas (R), Canais ON/OFF, Cadastro de PDVs, Excel e Impressão Separada em PNG/PDF.',
    category: 'Logística & Operações de Transporte',
    audience: 'Equipe de Logística, Roteirizadores, Supervisores e Operadores',
    prerequisites: 'Permissão de Gestão de Rotas e Cadastro de PDVs',
    accentRgb: [124, 58, 237],
    overviewBullets: [
      'Estrutura completa de operações: segregação entre AMBEV e LABASQUE e gestão por unidade (CDD BRASÍLIA e CDD GAMA).',
      'Movimentações P (Instalação / Positivação) e R (Recolha), classificação de canais ON / OFF e ciclo completo de 8 status.',
      'Cadastro mestre de PDVs (Pontos de Venda): código, razão/fantasia, endereço, bairro, telefone e histórico de atendimentos.',
      'Importação e Exportação em Excel para integração rápida com a programação diária das revendas/CDDs.',
      'Impressão inteligente de Romaneio/Rota do Dia em PNG ou PDF com separação automática entre AMBEV e LABASQUE.',
    ],
    sections: [
      {
        title: 'Conceitos Fundamentais de Logística no Refrimaxx',
        subtitle: 'Operações, CDDs, Tipos de Movimentação e Canais',
        blocks: [
          {
            type: 'paragraph',
            text: 'O módulo de Gestão de Rotas organiza toda a programação externa de entregas, trocas e recolhas de equipamentos nos Pontos de Venda (PDVs). Ele conversa diretamente com a Tela Inicial (Widget "Rotas do Dia") e garante visibilidade total do que saiu no caminhão e do que foi efetivamente concluído.',
          },
          {
            type: 'table',
            title: 'Parâmetros Padrão das Rotas',
            headers: ['Campo', 'Valores Oficiais', 'Significado Operacional'],
            colWidths: [34, 52, 92],
            rows: [
              [
                'Operação / Contrato',
                'AMBEV | LABASQUE',
                'Define o contrato atendido. Na impressão, o sistema separa automaticamente folhas de AMBEV e LABASQUE.',
              ],
              [
                'Unidade (CDD)',
                'CDD BRASILIA | CDD GAMA',
                'Centro de Distribuição de origem/atendimento para agrupamento logístico e indicadores.',
              ],
              [
                'Tipo de Movimento',
                'P (Positivação) | R (Recolha)',
                'P = Entrega/instalação de equipamento no PDV. R = Retirada de equipamento do PDV de volta ao galpão.',
              ],
              [
                'Canal',
                'ON | OFF',
                'Classificação comercial do ponto de venda (On-Trade: bares/restaurantes; Off-Trade: mercados/varejo).',
              ],
            ],
          },
        ],
      },
      {
        title: 'Ciclo de Status de uma Rota (8 Estados Oficiais)',
        subtitle: 'Acompanhamento fiel desde o agendamento até a baixa em campo',
        blocks: [
          {
            type: 'workflow',
            title: 'Fluxo Padrão de Execução da Rota',
            steps: [
              { step: '1. PROG.', label: 'AGENDADO', owner: 'Roteirização' },
              { step: '2. SAÍDA', label: 'EM ROTA', owner: 'Caminhão saiu' },
              { step: '3. PDV', label: 'EM ANDAMENTO', owner: 'No cliente' },
              { step: '4. BAIXA', label: 'CONCLUÍDO', owner: 'Assinado/OK' },
              { step: 'EXCEÇÃO', label: 'REAG./FECH./CANC.', owner: 'Com motivo' },
            ],
          },
          {
            type: 'table',
            title: 'Significado de Cada Status de Atendimento',
            headers: ['Status', 'Quando Aplicar', 'Ação Posterior Necessária'],
            colWidths: [36, 76, 66],
            rows: [
              ['AGENDADO', 'Serviço programado para a data da rota, aguardando carregamento.', 'Conferir RG carregado e liberar caminhão.'],
              ['EM ROTA', 'Caminhão já saiu do galpão com o equipamento/ordem a bordo.', 'Acompanhar retorno da equipe de campo.'],
              ['EM ANDAMENTO', 'Equipe chegou ao PDV e está executando a instalação ou recolha.', 'Aguardar confirmação de finalização.'],
              ['CONCLUÍDO', 'Entrega (P) ou Recolha (R) realizada com sucesso no PDV.', 'Conferir entrada/saída do RG no estoque.'],
              ['REAGENDADO', 'Cliente pediu nova data ou não coube na janela do dia.', 'Definir nova data na programação.'],
              ['PDV FECHADO', 'Equipe esteve no local mas o estabelecimento estava fechado.', 'Registrar horário/evidência e reagendar.'],
              ['Ñ AUTORIZ.', 'Responsável no PDV não autorizou a instalação ou recolha.', 'Sinalizar comercial/CDD imediatamente.'],
              ['CANCELADO', 'Ordem cancelada pelo CDD/comercial antes da execução.', 'Manter no histórico para justificativa de meta.'],
            ],
          },
        ],
      },
      {
        title: 'Montagem da Rota, Cadastro de PDVs e Importação Excel',
        subtitle: 'Como montar a programação diária em poucos minutos',
        blocks: [
          {
            type: 'steps',
            title: 'Passo a Passo: Criar e Gerenciar a Programação Diária',
            items: [
              {
                title: 'Cadastre ou atualize os PDVs na base',
                detail:
                  'Na aba "PDVs", mantenha código do cliente, nome fantasia, endereço completo, bairro, cidade, canal (ON/OFF) e telefone atualizados. Ao digitar o código do PDV na rota, o endereço é preenchido automaticamente.',
              },
              {
                title: 'Lance os atendimentos manualmente ou importe do Excel',
                detail:
                  'Para rotas grandes enviadas pelo CDD, clique em "Importar Excel", carregue a planilha padrão e revise a prévia antes de confirmar. Para ajustes rápidos, use "Novo Agendamento".',
              },
              {
                title: 'Vincule Motorista, Veículo, Data e RGs',
                detail:
                  'Defina o motorista/equipe, placa/rota, operação (AMBEV ou LABASQUE), CDD (Brasília ou Gama) e o RG exato do equipamento que está saindo ou sendo recolhido.',
              },
              {
                title: 'Atualize os Status no Retorno da Equipe',
                detail:
                  'Conforme o motorista envia os retornos ou retorna ao galpão, atualize cada linha para CONCLUÍDO, PDV FECHADO, REAGENDADO ou Ñ AUTORIZ. com observação objetiva.',
              },
            ],
          },
        ],
      },
      {
        title: 'Impressão de Rota (PNG/PDF) e Separação Automática AMBEV vs LABASQUE',
        subtitle: 'Documentos limpos prontos para entregar ao motorista ou enviar no WhatsApp',
        blocks: [
          {
            type: 'bullets',
            items: [
              {
                lead: 'Impressão em PDF (Pronto para Prancheta)',
                text: 'Gera a folha oficial da rota do dia com cabeçalho, data, CDD, motorista, sequência de PDVs, tipo (P/R), RG, modelo e espaço de conferência.',
              },
              {
                lead: 'Exportação em Imagem PNG (Pronto para WhatsApp)',
                text: 'Gera uma imagem de alta nitidez otimizada para enviar diretamente no grupo/WhatsApp do motorista sem ele precisar abrir PDF no celular.',
              },
              {
                lead: 'Separação Automática AMBEV e LABASQUE',
                text: 'Quando a data selecionada contém rotas mistas, o sistema separa automaticamente a impressão/exportação de AMBEV da de LABASQUE, evitando mistura de documentos entre contratos.',
              },
              {
                lead: 'Relatórios e Exportação Excel',
                text: 'Exporte o histórico filtrado por período, CDD, status ou motorista para prestação de contas e cálculo de taxa de sucesso (entregas concluídas vs insucessos).',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Atenção no Retorno de Recolhas (R)',
            text: 'Todo equipamento marcado como "R - CONCLUÍDO" na rota deve ter seu RG conferido fisicamente na descarga do galpão e receber o status "Aguardando Avaliação" no Painel de Estoque para entrar na fila da Oficina.',
          },
        ],
      },
      {
        title: 'Checklist Logístico e Solução de Problemas (FAQ)',
        subtitle: 'Garantindo saída rápida dos caminhões e zero erro de entrega',
        blocks: [
          {
            type: 'checklist',
            title: 'Checklist Diário de Rotas',
            items: [
              'Confirmar até o final da tarde anterior todos os RGs de Positivação (P) já liberados pela Oficina.',
              'Conferir endereço, telefone e canal (ON/OFF) de cada PDV antes de imprimir a rota.',
              'Gerar as folhas separadas (AMBEV e LABASQUE) em PDF para o motorista e PNG para acompanhamento.',
              'No retorno do caminhão, dar baixa em 100% dos status no mesmo dia (não deixar "EM ROTA" aberto para o dia seguinte).',
              'Conferir no Home Hub se o contador de Rotas do Dia zerou pendências.',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Na hora de imprimir, as rotas da Labasque não apareceram junto com as da Ambev.',
                cause: 'Por regra de contrato, o sistema separa automaticamente os documentos AMBEV e LABASQUE.',
                solution:
                  'Verifique os arquivos/páginas gerados separadamente ou selecione o filtro específico da operação desejada antes de exportar.',
              },
              {
                problem: 'Importei o Excel de rotas e um PDV ficou sem endereço.',
                cause: 'Código do PDV novo ainda não existia no Cadastro de PDVs ou a coluna de endereço estava vazia na planilha.',
                solution:
                  'Complete o endereço diretamente na aba PDVs — na próxima rota do mesmo cliente, o sistema já preencherá automaticamente.',
              },
            ],
          },
        ],
      },
    ],
  },
];
